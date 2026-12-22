import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { galleryItemId } from '../src/gallery.js';
import { readBookmarkHistory, promoteComparison } from '../src/gallery-history.js';
import { launchBrowser } from '../src/browser.js';
import { startGalleryServer } from '../src/gallery-server.js';

test('shows historical checks and safely promotes a selected comparison', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-history-'));
  const hash = 'a'.repeat(64), checkId = '11111111-1111-4111-8111-111111111111';
  const image = `screenshots/${hash}.png`;
  const bookmark = { guid: 'fixture', url: 'https://example.test/', title: 'Fixture',
    status: 'success', screenshot: image, scannedAt: '2020-01-01T00:00:00Z' };
  const id = galleryItemId(bookmark);
  const checkDir = path.join(dir, 'checks', id);
  const original = JSON.stringify({ bookmarks: [bookmark] });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64');
  let gallery, browser;
  try {
    await fs.mkdir(path.join(dir, 'screenshots'), { recursive: true });
    await fs.mkdir(path.join(checkDir, 'screenshots'), { recursive: true });
    await fs.writeFile(path.join(dir, image), png);
    await fs.writeFile(path.join(checkDir, image), png);
    await fs.writeFile(path.join(dir, 'manifest.json'), original);
    await fs.writeFile(path.join(checkDir, 'manifest.json'), JSON.stringify({ bookmarks: [{
      ...bookmark, checkHistory: [{ id: checkId, url: bookmark.url, status: 'success',
        screenshot: image, checkedAt: '2021-01-01T00:00:00Z', source: 'comparison' }]
    }] }));
    const entries = await readBookmarkHistory(dir, id);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].category, 'comparison');
    gallery = await startGalleryServer(dir, { port: 0, open: false, cookieSource: 'none' });
    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(gallery.url);
    await page.getByRole('button', { name: 'История', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#history-right').options.length === 2);
    assert.equal(await page.locator('#history-save').isEnabled(), true);
    await page.locator('#history-save').click();
    await page.waitForFunction(() => document.querySelector('#history-message').textContent.includes('запазена'));
    const stored = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).bookmarks[0];
    assert.equal(stored.screenshot, image);
    assert.equal(stored.checkHistory.length, 2);
    const promoted = stored.checkHistory.find(c => c.promotedFrom === checkId);
    assert.ok(promoted);
    assert.deepEqual(await fs.readFile(path.join(dir, promoted.screenshot)), png);
    await promoteComparison(dir, id, checkId);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).bookmarks[0].checkHistory.length, 2);
    assert.equal((await fetch(gallery.url + 'api/history/' + id + '/' + checkId + '/save', { method: 'POST' })).status, 403);
    await assert.rejects(promoteComparison(dir, id, '22222222-2222-4222-8222-222222222222'));
    assert.deepEqual(await fs.readFile(path.join(dir, image)), png);
  } finally {
    await browser?.close();
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
