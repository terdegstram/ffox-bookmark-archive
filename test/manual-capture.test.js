import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeCaptureUrl, findBookmarkByUrl, saveCapturedImage, registerBookmark } from '../src/manual-capture.js';
import { galleryItemId } from '../src/gallery.js';
import { tinyPng } from './helpers/png.js';

test('capture URL ignores trailing hash and Cloudflare challenge parameters', () => {
  assert.equal(normalizeCaptureUrl('https://example.test/page?__cf_chl_rt_tk=abc&id=7#top'),
    'https://example.test/page?id=7');
  assert.equal(normalizeCaptureUrl('https://example.test'), 'https://example.test/');
  assert.throws(() => normalizeCaptureUrl('file:///etc/passwd'), /HTTP/);
});

test('bookmark resolution prefers the exact URL, then the normalized one', () => {
  const manifest = { bookmarks: [
    { guid: 'a', url: 'https://example.test/page' },
    { guid: 'b', url: 'https://example.test/other' }
  ] };
  assert.equal(findBookmarkByUrl(manifest, 'https://example.test/page').guid, 'a');
  assert.equal(findBookmarkByUrl(manifest, 'https://example.test/page?__cf_chl_rt_tk=token').guid, 'a');
  assert.throws(() => findBookmarkByUrl(manifest, 'https://missing.test/'), /не е намерен/);
  assert.throws(() => findBookmarkByUrl({ bookmarks: [
    { guid: 'c', url: 'https://example.test/page?a=1&__cf_chl_rt_tk=one' },
    { guid: 'd', url: 'https://example.test/page?a=1' }
  ] }, 'https://example.test/page?a=1&__cf_chl_rt_tk=two'), error => error.code === 'AMBIGUOUS');
});

test('captured image is stored as a manual history entry for the matching bookmark', async () => {  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-capture-'));
  const bookmark = { guid: 'fixture', url: 'https://example.test/page', title: 'Page',
    status: 'challenge', httpStatus: 403, scannedAt: '2026-01-01T00:00:00Z' };
  const manifestPath = path.join(dir, 'manifest.json');
  try {
    await fs.writeFile(manifestPath, JSON.stringify({ bookmarks: [bookmark] }));
    const saved = await saveCapturedImage(dir, 'https://example.test/page?__cf_chl_rt_tk=token', tinyPng());
    assert.equal(saved.bookmark.id, galleryItemId(bookmark));
    assert.equal(saved.bookmark.title, 'Page');
    assert.ok(await fs.stat(path.join(dir, saved.image)).then(stat => stat.isFile()));
    const stored = JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks[0];
    assert.equal(stored.status, 'challenge');
    assert.equal(stored.httpStatus, 403);
    assert.equal(stored.checkHistory.length, 2); // one migrated legacy entry, one manual
    assert.equal(stored.checkHistory[0].source, 'legacy');
    assert.equal(stored.checkHistory.at(-1).source, 'manual');
    assert.equal(stored.checkHistory.at(-1).status, 'manual_capture');
    assert.equal(stored.checkHistory.at(-1).screenshot, saved.image.slice(1));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('registering a new bookmark creates a record without a screenshot', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-register-'));
  const manifestPath = path.join(dir, 'manifest.json');
  try {
    await fs.writeFile(manifestPath, JSON.stringify({ bookmarks: [] }));
    const first = await registerBookmark(dir, 'https://new.test/page?__cf_chl_rt_tk=token',
      { guid: 'AbCdEf123456', title: 'New page', folderPath: 'Bookmarks Menu/EMAG' });
    assert.equal(first.created, true);
    let stored = JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].guid, 'AbCdEf123456');
    assert.equal(stored[0].url, 'https://new.test/page');
    assert.equal(stored[0].status, 'unknown');
    assert.equal(stored[0].screenshot, undefined);
    assert.equal(stored[0].checkHistory, undefined);

    const second = await registerBookmark(dir, 'https://new.test/page', { guid: 'AbCdEf123456', title: 'Друго заглавие' });
    assert.equal(second.created, false);
    stored = JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].title, 'New page');

    await assert.rejects(() => registerBookmark(dir, 'https://missing.test/', {}), error => error.code === 'ENOENT');
    await assert.rejects(() => registerBookmark(dir, 'https://other.test/', { guid: 'bad guid' }), error => error.code === 'ENOENT');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('capture creates a missing archive record from Firefox bookmark metadata', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-capture-create-'));
  const manifestPath = path.join(dir, 'manifest.json');
  try {
    await fs.writeFile(manifestPath, JSON.stringify({ bookmarks: [] }));
    const saved = await saveCapturedImage(
      dir, 'https://new.test/article?__cf_chl_rt_tk=token', tinyPng(),
      { guid: 'AbCdEf123456', title: 'New article', folderPath: 'Bookmarks Menu/EMAG' }
    );
    assert.equal(saved.created, true);
    const stored = JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks[0];
    assert.equal(stored.guid, 'AbCdEf123456');
    assert.equal(stored.url, 'https://new.test/article');
    assert.equal(stored.title, 'New article');
    assert.equal(stored.folderPath, 'Bookmarks Menu/EMAG');
    assert.equal(stored.status, 'unknown');
    assert.equal(stored.checkHistory.at(-1).source, 'manual');

    const again = await saveCapturedImage(dir, 'https://new.test/article', tinyPng(), { guid: 'AbCdEf123456' });
    assert.equal(again.created, false);
    assert.equal(JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks.length, 1);

    await assert.rejects(() => saveCapturedImage(dir, 'https://missing.test/', tinyPng()), error => error.code === 'ENOENT');
    await assert.rejects(() => saveCapturedImage(dir, 'https://other.test/', tinyPng(), { guid: 'bad guid' }), error => error.code === 'ENOENT');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
