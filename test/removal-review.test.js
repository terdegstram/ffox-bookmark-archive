import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { reviewForResult, decideRemoval } from '../src/removal-review.js';
import { galleryItemId } from '../src/gallery.js';
import { startGalleryServer } from '../src/gallery-server.js';
import { launchBrowser } from '../src/browser.js';

test('only final eligible results become proposals; new checks invalidate approval', () => {
  const base = { guid: 'bookmark', url: 'https://example.test/', scannedAt: '2026-01-01', status: 'http_error', httpStatus: 403 };
  assert.equal(reviewForResult(null, base).reason, 'http_403');
  assert.equal(reviewForResult(null, { ...base, httpStatus: 200, removedReason: 'listing_deleted', status: 'removed' }).reason, 'listing_deleted');
  assert.equal(reviewForResult(null, { ...base, status: 'challenge' }), undefined);
  assert.equal(reviewForResult(null, { ...base, status: 'interrupted' }), undefined);
  assert.equal(reviewForResult(null, { ...base, httpStatus: 404 }), undefined);
  assert.equal(reviewForResult(null, { ...base, status: 'success', httpStatus: 200, attemptHistory: [{ httpStatus: 403 }] }), undefined);
  assert.equal(reviewForResult({ removalReview: { state: 'approved' } }, { ...base, status: 'success', httpStatus: 200 }).state, 'stale');
});

test('review UI approves locally without touching any Firefox data; stale decisions rejected', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-review-'));
  const item = { guid: 'fixture', url: 'https://example.test/', title: 'Fixture', folderPath: 'Test', status: 'http_error', httpStatus: 403, scannedAt: '2026-01-01T00:00:00Z' };
  item.removalReview = reviewForResult(null, item);
  const id = galleryItemId(item);
  let gallery, browser;
  try {
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [item] }));
    await assert.rejects(decideRemoval(dir, id, 'approved', 'old'), /changed/);
    gallery = await startGalleryServer(dir, { port: 0, open: false, cookieSource: 'none' });
    assert.equal((await fetch(`${gallery.url}api/removal-review/${id}`, { method: 'POST' })).status, 403);
    browser = await launchBrowser(); const page = await browser.newPage();
    await page.goto(gallery.url);
    await page.getByRole('button', { name: 'Предложения за премахване' }).click();
    await page.getByRole('button', { name: 'Одобри за премахване' }).click();
    await page.getByText('Одобрено за бъдещо премахване', { exact: false }).waitFor();
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(saved.bookmarks[0].removalReview.state, 'approved');
    assert.equal(saved.bookmarks[0].guid, item.guid);
    await assert.rejects(decideRemoval(dir, id, 'rejected', item.scannedAt), /changed/);
  } finally {
    await browser?.close();
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
