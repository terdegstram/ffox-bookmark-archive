import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { galleryItemId } from '../src/gallery.js';
import { startGalleryServer } from '../src/gallery-server.js';
import { launchBrowser } from '../src/browser.js';

test('manual JPEG upload and clipboard PNG add versions without changing the automatic result', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-manual-'));
  const bookmark = { guid: 'fixture', url: 'https://example.test/', title: 'Fixture',
    status: 'challenge', httpStatus: 403, scannedAt: '2026-01-01T00:00:00Z' };
  const manifestPath = path.join(dir, 'manifest.json');
  let gallery, browser;
  try {
    await fs.writeFile(manifestPath, JSON.stringify({ bookmarks: [bookmark] }));
    gallery = await startGalleryServer(dir, { port: 0, open: false, cookieSource: 'none' });
    const endpoint = `${gallery.url}api/manual-image/${galleryItemId(bookmark)}`;
    const headers = { 'Content-Type': 'image/png', 'X-Gallery-Request': 'manual-image' };
    assert.equal((await fetch(endpoint, { method: 'POST', headers, body: 'bad' })).status, 403);
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers, Origin: new URL(gallery.url).origin }, body: 'bad' })).status, 400);
    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto(gallery.url);
    await page.getByRole('button', { name: 'Добави снимка ръчно' }).click();
    const jpeg = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
    await page.locator('#manual-file').setInputFiles({ name: 'fixture.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
    await page.locator('#manual-preview').waitFor();
    assert.equal(JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks[0].checkHistory, undefined);
    await page.getByRole('button', { name: 'Запази в архива' }).click();
    await page.getByText('Запазена като основна снимка.', { exact: false }).waitFor();

    await page.evaluate(async () => {
      const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve));
      const data = new DataTransfer();
      data.items.add(new File([png], 'paste.png', { type: 'image/png' }));
      document.querySelector('#manual-dialog').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }));
    });
    await page.getByRole('button', { name: 'Запази в архива' }).click();
    await page.getByText('Запазена като основна снимка.', { exact: false }).waitFor();
    const record = JSON.parse(await fs.readFile(manifestPath, 'utf8')).bookmarks[0];
    const { checkHistory, ...unchanged } = record;
    assert.deepEqual(unchanged, bookmark);
    assert.equal(checkHistory.filter(check => check.source === 'manual').length, 2);
    assert.notEqual(checkHistory.at(-1).screenshot, checkHistory.at(-2).screenshot);
    const [item] = await (await fetch(`${gallery.url}api/bookmarks`)).json();
    assert.equal(item.manual, true);
    assert.equal(item.status, 'challenge');
    assert.equal(item.image, checkHistory.at(-1).screenshot);
    assert.equal((await fetch(gallery.url + item.image)).status, 200);

    // A later automatic success keeps its own result, but cannot replace the manual cover.
    const automatic = `screenshots/${'a'.repeat(64)}.png`;
    await fs.copyFile(path.join(dir, item.image), path.join(dir, automatic));
    await fs.writeFile(manifestPath, JSON.stringify({ bookmarks: [{
      ...record, screenshot: automatic, status: 'success', httpStatus: 200
    }] }));
    const [afterScan] = await (await fetch(`${gallery.url}api/bookmarks`)).json();
    assert.equal(afterScan.status, 'success');
    assert.equal(afterScan.image, item.image);
    assert.equal(afterScan.manual, true);
  } finally {
    await browser?.close();
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(resolve => gallery.server.close(resolve)); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
