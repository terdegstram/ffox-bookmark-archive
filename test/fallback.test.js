import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { scanBookmarks } from '../src/scanner.js';

test('headless failure recovers headed, preserves cookies and bounds failures', async () => {
  const requests = [];
  const server = createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    const headless = req.headers['user-agent'].includes('HeadlessChrome');
    requests.push({ url: req.url, headless, cookies: req.headers.cookie });
    if (req.url === '/ok') res.setHeader('Set-Cookie', 'fixture=present; Path=/; HttpOnly');
    const blocked = req.url === '/blocked' || (req.url === '/recover' && headless);
    res.writeHead(blocked ? 403 : 200, { 'Content-Type': 'text/html' });
    res.end(blocked ? '<h1>Forbidden</h1>' : '<h1>Product</h1>');
  });
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'ffox-fallback-'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bookmarks = ['/ok', '/recover', '/blocked'].map((suffix, position) => ({
    guid: suffix, title: suffix, url: `http://127.0.0.1:${server.address().port}${suffix}`, position
  }));
  try {
    await scanBookmarks({ folders: [{ path: 'Test', name: 'Test', bookmarks }],
      folderPath: 'Test', outputDir, timeoutMs: 10000, delayMs: 0, limit: 3, challengeWaitMs: 0 });
    const { bookmarks: results } = JSON.parse(await readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
    assert.equal(results[0].status, 'success');
    assert.equal(results[0].attempts, 1);
    assert.equal(results[1].status, 'success');
    assert.equal(results[1].browserMode, 'headed');
    assert.equal(results[1].attempts, 2);
    assert.equal(results[1].attemptHistory[0].httpStatus, 403);
    assert.equal(results[2].status, 'http_error');
    assert.equal(results[2].attempts, 2);
    for (const attempt of results[2].attemptHistory) {
      assert.ok((await readFile(path.join(outputDir, attempt.diagnosticScreenshot))).length > 0);
    }
    assert.equal(requests.filter((req) => req.url === '/blocked').length, 2);
    assert.match(requests.find((req) => req.url === '/recover' && !req.headless).cookies, /fixture=present/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(outputDir, { recursive: true, force: true });
  }
});
