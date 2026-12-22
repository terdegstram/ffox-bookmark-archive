import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startGalleryServer } from '../src/gallery-server.js';
import { tinyPng } from './helpers/png.js';

const token = 'c'.repeat(32);
const bookmark = { guid: 'fixture', url: 'https://example.test/page', title: 'Page',
  status: 'challenge', httpStatus: 403, scannedAt: '2026-01-01T00:00:00Z' };

async function withGallery(options, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-capture-api-'));
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [bookmark] }));
  const gallery = await startGalleryServer(dir, { port: 0, open: false, cookieSource: 'none', ...options });
  try {
    await run({ gallery, dir });
  } finally {
    gallery.server.closeAllConnections();
    await new Promise(resolve => gallery.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const capture = (gallery, { url = bookmark.url, pngBase64 = tinyPng().toString('base64'), bookmark: meta, headers = {} } = {}) =>
  fetch(`${gallery.url}api/manual-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Capture-Token': token, Origin: 'moz-extension://test-ext', ...headers },
    body: JSON.stringify(meta ? { url, pngBase64, bookmark: meta } : { url, pngBase64 })
  });

test('capture API requires a token and a Firefox extension origin', async () => {
  await withGallery({ captureToken: token }, async ({ gallery }) => {
    assert.equal((await capture(gallery, { headers: { 'X-Capture-Token': '' } })).status, 403);
    assert.equal((await capture(gallery, { headers: { 'X-Capture-Token': 'w'.repeat(32) } })).status, 403);
    assert.equal((await capture(gallery, { headers: { Origin: 'http://127.0.0.1:8765' } })).status, 403);
    const preflight = await fetch(`${gallery.url}api/manual-capture`, {
      method: 'OPTIONS',
      headers: { Origin: 'moz-extension://test-ext', 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'moz-extension://test-ext');
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Capture-Token/i);
  });
});

test('capture API is disabled without a configured token', async () => {
  await withGallery({ captureToken: '' }, async ({ gallery }) => {
    assert.equal((await capture(gallery)).status, 503);
  });
});

test('capture API attaches the image to the bookmark matched by URL', async () => {
  await withGallery({ captureToken: token }, async ({ gallery, dir }) => {
    const response = await capture(gallery, { url: `${bookmark.url}?__cf_chl_rt_tk=token` });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.equal(saved.bookmark.url, bookmark.url);
    assert.equal(saved.bookmark.title, 'Page');
    assert.ok(await fs.stat(path.join(dir, saved.image)).then(stat => stat.isFile()));
    const [item] = await (await fetch(`${gallery.url}api/bookmarks`)).json();
    assert.equal(item.manual, true);
    assert.equal(item.status, 'challenge');
    assert.equal(item.image, saved.image.slice(1));
    assert.equal((await fetch(gallery.url + item.image)).status, 200);
  });
});

test('capture API creates a record for a new bookmark sent by the add-on', async () => {
  await withGallery({ captureToken: token }, async ({ gallery, dir }) => {
    const response = await capture(gallery, {
      url: 'https://new.test/article?__cf_chl_rt_tk=token',
      bookmark: { guid: 'AbCdEf123456', title: 'New article', folderPath: 'Bookmarks Menu/EMAG' }
    });
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.equal(saved.created, true);
    assert.equal(saved.bookmark.url, 'https://new.test/article');
    const items = await (await fetch(`${gallery.url}api/bookmarks`)).json();
    const item = items.find(entry => entry.url === 'https://new.test/article');
    assert.ok(item, 'the new record is visible in the gallery');
    assert.equal(item.manual, true);
    assert.equal(item.folder, 'Bookmarks Menu/EMAG');
    assert.equal(item.status, 'unknown');
    const stored = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).bookmarks;
    assert.equal(stored.length, 2);
    assert.equal(stored.find(entry => entry.guid === 'AbCdEf123456').checkHistory.at(-1).source, 'manual');
  });
});

test('register API creates a record without an image and is idempotent', async () => {
  await withGallery({ captureToken: token }, async ({ gallery, dir }) => {
    const post = body => fetch(`${gallery.url}api/register-bookmark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Capture-Token': token, Origin: 'moz-extension://test-ext' },
      body: JSON.stringify(body)
    });
    const meta = { guid: 'AbCdEf123456', title: 'New page', folderPath: 'Bookmarks Menu/EMAG' };
    const first = await post({ url: 'https://new.test/page', bookmark: meta });
    assert.equal(first.status, 201);
    assert.equal((await first.json()).created, true);

    const second = await post({ url: 'https://new.test/page', bookmark: meta });
    assert.equal(second.status, 200);
    assert.equal((await second.json()).created, false);

    const items = await (await fetch(`${gallery.url}api/bookmarks`)).json();
    const item = items.find(entry => entry.url === 'https://new.test/page');
    assert.ok(item, 'the registered record is visible');
    assert.equal(item.image, null);
    assert.equal(item.manual, false);
    assert.equal(item.status, 'unknown');
    assert.equal(item.folder, 'Bookmarks Menu/EMAG');
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).bookmarks.length, 2);

    assert.equal((await post({ url: 'https://missing.test/' })).status, 404);
    assert.equal((await fetch(`${gallery.url}api/register-bookmark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Capture-Token': token, Origin: 'http://127.0.0.1:8765' },
      body: JSON.stringify({ url: 'https://new.test/page', bookmark: meta })
    })).status, 403);
  });
});

test('capture API rejects unknown URLs and invalid images', async () => {
  await withGallery({ captureToken: token }, async ({ gallery }) => {
    assert.equal((await capture(gallery, { url: 'https://missing.test/' })).status, 404);
    assert.equal((await capture(gallery, { pngBase64: 'bm90IGEgcG5n' })).status, 400);
    assert.equal((await capture(gallery, { pngBase64: 'bad!' })).status, 400);
    assert.equal((await fetch(`${gallery.url}api/manual-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'X-Capture-Token': token, Origin: 'moz-extension://test-ext' },
      body: '{}'
    })).status, 415);
  });
});
