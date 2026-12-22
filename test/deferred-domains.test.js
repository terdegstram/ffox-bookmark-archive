import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { scanBookmarks } from '../src/scanner.js';
import { openManifestStore } from '../src/storage.js';
import { deferredMap, normalizeDomain } from '../src/deferred-domains.js';

test('challenge defers domain across runs without replacing previous entries', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-deferred-'));
  const requests = [];
  const site = createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    requests.push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/challenge' ? '<title>Just a moment</title><body>Verify you are human</body>'
      : '<title>Product</title><body><h1>Available product</h1></body>');
  });
  site.listen(0); await once(site, 'listening');
  const port = site.address().port;
  const bookmarks = [
    { guid: 'one', title: 'Challenge', url: `http://127.0.0.1:${port}/challenge` },
    { guid: 'two', title: 'Do not visit', url: `http://127.0.0.1:${port}/blocked` },
    { guid: 'three', title: 'Other host', url: `http://localhost:${port}/other` }
  ];
  try {
    const prior = { ...bookmarks[1], status: 'success', screenshot: `screenshots/${'a'.repeat(64)}.png`, scannedAt: '2020' };
    await fs.mkdir(path.join(dir, 'screenshots'));
    await fs.writeFile(path.join(dir, prior.screenshot), 'existing-image');
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [prior] }));
    const options = { folders: [{ name: 'Test', path: 'Test', bookmarks }], folderPath: 'Test', outputDir: dir,
      timeoutMs: 10000, delayMs: 0, limit: 3, challengeWaitMs: 0, readyWaitMs: 10000, force: true };
    await scanBookmarks(options);
    let manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json')));
    assert.ok(manifest.deferredDomains['127.0.0.1']);
    assert.equal(manifest.bookmarks.find(b => b.guid === 'two').screenshot, prior.screenshot);
    assert.equal(manifest.bookmarks.find(b => b.guid === 'one').status, 'challenge');
    assert.deepEqual(requests, ['/challenge', '/other']); // No headed fallback for the challenge.
    await scanBookmarks({ ...options, limit: 2 });
    assert.deepEqual(requests, ['/challenge', '/other']);
    const store = await openManifestStore(dir);
    delete deferredMap(store.manifest)[normalizeDomain('127.0.0.1')];
    await store.save(store.manifest); await store.close();
    await scanBookmarks({ ...options, folders: [{ name: 'Test', path: 'Test', bookmarks: [bookmarks[1]] }] });
    manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json')));
    assert.equal(manifest.bookmarks.find(b => b.guid === 'two').status, 'success');
    assert.deepEqual(requests, ['/challenge', '/other', '/blocked']);
  } finally {
    site.closeAllConnections(); await new Promise(resolve => site.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
