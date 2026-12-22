import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { startGalleryServer } from '../src/gallery-server.js';
import { galleryItemId } from '../src/gallery.js';
import { launchBrowser } from '../src/browser.js';

test('on-demand comparison captures only selected URL and preserves archive across success and 404', async () => {
  let status = 200, visits = 0;
  const site = createServer((req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    visits++;
    res.writeHead(status, { 'Content-Type': 'text/html' });
    res.end(status === 200 ? '<title>Current product</title><h1>Current product</h1>' : '<title>Missing</title><h1>404 Not found</h1>');
  });
  site.listen(0, '127.0.0.1'); await once(site, 'listening');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-compare-'));
  let gallery, browser;
  try {
    const url = `http://127.0.0.1:${site.address().port}/product`;
    const image = `screenshots/${createHash('sha256').update(url).digest('hex')}.png`;
    const bookmark = { guid: 'fixture', title: 'Archived product', url, folderPath: 'Test', status: 'success', screenshot: image, scannedAt: '2020-01-01T00:00:00Z' };
    const original = JSON.stringify({ bookmarks: [bookmark, { guid: 'unvisited', title: 'Not selected', url: url + '/other', folderPath: 'Test' }] });
    await fs.mkdir(path.join(dir, 'screenshots'));
    browser = await launchBrowser();
    const page = await browser.newPage();
    // Fixed archive fixture: only the requested current image needs a capture.
    await fs.writeFile(path.join(dir, image), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII=', 'base64'));
    const originalImage = await fs.readFile(path.join(dir, image));
    await fs.writeFile(path.join(dir, 'manifest.json'), original);
    gallery = await startGalleryServer(dir, { port: 0, open: false, cookieSource: 'none' });
    const endpoint = gallery.url + 'api/checks/' + galleryItemId(bookmark);
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 403);
    await page.goto(gallery.url);
    assert.equal(visits, 0);
    await page.getByRole('button', { name: 'Сравни със сега' }).first().click();
    // Duplicate submissions share the pending job rather than navigate twice.
    await fetch(endpoint, { method: 'POST', headers: { Origin: new URL(gallery.url).origin, 'X-Gallery-Request': 'compare' } });
    await page.waitForFunction(() => document.querySelector('#current-preview img'), {}, { timeout: 45000 });
    assert.match(await page.locator('#compare-status').innerText(), /HTTP 200/);
    assert.equal(visits, 1);
    const first = await (await fetch(endpoint)).json();
    assert.equal(first.result.status, 'success');
    assert.equal((await fetch(new URL(first.result.image, gallery.url))).status, 200);
    status = 404;
    await page.getByRole('button', { name: 'Провери отново' }).click();
    await page.waitForFunction(() => document.querySelector('#compare-status').textContent.includes('HTTP 404'), {}, { timeout: 45000 });
    assert.equal(visits, 2);
    assert.equal(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'), original);
    assert.deepEqual(await fs.readFile(path.join(dir, image)), originalImage);
    const last = await (await fetch(endpoint)).json();
    assert.equal(last.result.diagnostic, true);
    assert.equal(last.result.httpStatus, 404);
    await page.locator('#compare-close').click();
    await page.getByRole('button', { name: 'Сравни със сега' }).first().click();
    await page.waitForFunction(() => document.querySelector('#compare-status').textContent.includes('HTTP 404'));
    assert.equal(visits, 2); // Reopening shows stored result without visiting again.
  } finally {
    await browser?.close();
    if (gallery) { gallery.server.closeAllConnections(); await new Promise(r => gallery.server.close(r)); }
    site.closeAllConnections(); await new Promise(r => site.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
