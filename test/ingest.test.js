import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { startGalleryServer } from '../src/gallery-server.js';

test('authenticated ingest commits once, preserves prior image and rejects unsafe input', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-ingest-'));
  const oldImage = `screenshots/${'a'.repeat(64)}.png`;
  const bookmark = { guid: 'fixture', url: 'https://example.test/', title: 'Test', status: 'success', scannedAt: '2020-01-01T00:00:00Z', screenshot: oldImage };
  const token = 'test-token-0123456789-0123456789-0123456789';
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64');
  let gallery;
  try {
    await fs.mkdir(path.join(dir, 'screenshots'));
    await fs.writeFile(path.join(dir, oldImage), image);
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [bookmark] }));
    gallery = await startGalleryServer(dir, { port: 0, open: false, ingestToken: token });
    const payload = { id: randomUUID(), bookmark: { guid: bookmark.guid, url: bookmark.url },
      result: { status: 'success', scannedAt: '2026-01-01T00:00:00Z', httpStatus: 200 }, pngBase64: image.toString('base64') };
    const send = (body, headers = {}) => fetch(gallery.url + 'api/ingest', { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-Ingest-Token': token, ...headers
    }, body: JSON.stringify(body) });
    assert.equal((await send(payload, { 'X-Ingest-Token': 'wrong' })).status, 403);
    assert.equal((await send(payload, { Origin: 'http://evil.test' })).status, 403);
    assert.equal((await send({ ...payload, pngBase64: 'bad!' })).status, 409);
    const first = await send(payload); assert.equal(first.status, 200);
    assert.equal((await first.json()).duplicate, false);
    const second = await send(payload); assert.equal((await second.json()).duplicate, true);
    assert.equal((await send({ ...payload, result: { ...payload.result, status: 'error' } })).status, 409);
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).bookmarks[0];
    assert.equal(saved.checkHistory.length, 2);
    assert.equal(saved.lastSuccessful.screenshot, oldImage);
    assert.deepEqual(await fs.readFile(path.join(dir, oldImage)), image);
    assert.deepEqual(await fs.readFile(path.join(dir, saved.screenshot)), image);
    assert.equal((await fetch(gallery.url + saved.screenshot)).status, 200);
  } finally {
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
