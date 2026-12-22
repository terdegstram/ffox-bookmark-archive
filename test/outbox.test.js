import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createOutbox } from '../src/outbox.js';
import { startGalleryServer } from '../src/gallery-server.js';
import { scanBookmarks } from '../src/scanner.js';

test('offline result stays queued and is delivered once after service restart', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-outbox-'));
  const archive = path.join(root, 'gallery'), scanner = path.join(root, 'scanner');
  const token = 'fixture-token-0123456789-0123456789';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64');
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  let gallery;
  try {
    await fs.mkdir(path.join(scanner, 'screenshots'), { recursive: true });
    await fs.mkdir(archive);
    await fs.writeFile(path.join(archive, 'manifest.json'), JSON.stringify({ bookmarks: [] }));
    const imagePath = `screenshots/${'a'.repeat(64)}.png`;
    await fs.writeFile(path.join(scanner, imagePath), png);
    const bookmark = { guid: 'fixture', url: 'https://example.test/', title: 'Fixture', folderPath: 'Test', position: 0 };
    const id = randomUUID();
    const result = { status: 'success', scannedAt: '2026-01-01T00:00:00Z', httpStatus: 200,
      screenshot: imagePath, checkHistory: [{ id }] };
    const address = `http://127.0.0.1:${port}`;
    const offline = createOutbox(root, address, token);
    await offline.enqueue(bookmark, result, scanner);
    assert.equal(await offline.flush(), false);
    assert.deepEqual(await fs.readdir(offline.dir), [`${id}.json`]);
    gallery = await startGalleryServer(archive, { port, open: false, ingestToken: token });
    const restarted = createOutbox(root, address, token);
    assert.equal(await restarted.flush(), true);
    assert.deepEqual(await fs.readdir(restarted.dir), []);
    const manifest = JSON.parse(await fs.readFile(path.join(archive, 'manifest.json'), 'utf8'));
    assert.equal(manifest.bookmarks.length, 1);
    assert.equal(manifest.bookmarks[0].checkHistory.at(-1).ingestId, id);
    assert.deepEqual(await fs.readFile(path.join(archive, manifest.bookmarks[0].screenshot)), png);
    assert.throws(() => createOutbox(root, 'http://example.test/', token), /127/);
  } finally {
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('scanner stages and sends a single local capture without writing gallery directly', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-outbox-scan-'));
  const archive = path.join(root, 'gallery'), work = path.join(root, 'scanner');
  const token = 'fixture-token-0123456789-0123456789';
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Fixture</title><main><h1>Local product</h1></main>');
  });
  site.listen(0, '127.0.0.1'); await once(site, 'listening');
  let gallery;
  try {
    await fs.mkdir(archive);
    await fs.writeFile(path.join(archive, 'manifest.json'), JSON.stringify({ bookmarks: [] }));
    gallery = await startGalleryServer(archive, { port: 0, open: false, ingestToken: token });
    const outbox = createOutbox(root, gallery.url, token);
    const bookmark = { guid: 'fixture', title: 'Local', url: `http://127.0.0.1:${site.address().port}/`, position: 0 };
    await scanBookmarks({ folders: [{ name: 'Test', path: 'Test', bookmarks: [bookmark] }],
      folderPath: 'Test', outputDir: work, timeoutMs: 10000, delayMs: 0, limit: 1,
      autoFallback: false, readyWaitMs: 10000, outbox });
    const manifest = JSON.parse(await fs.readFile(path.join(archive, 'manifest.json'), 'utf8'));
    assert.equal(manifest.bookmarks[0].status, 'success');
    assert.equal(manifest.bookmarks[0].checkHistory[0].source, 'api');
    assert.deepEqual(await fs.readdir(outbox.dir), []);
  } finally {
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    site.closeAllConnections(); await new Promise(resolve => site.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
});
