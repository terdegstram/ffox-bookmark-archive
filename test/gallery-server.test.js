import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startGalleryServer } from '../src/gallery-server.js';
import { launchBrowser } from '../src/browser.js';

test('serves local gallery, updates live, and restricts served paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-gallery-'));
  const manifest = { bookmarks: [{ title: 'First page', url: 'https://example.test/', folderPath: 'Test', status: 'error' }] };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  let server, browser;
  try {
    const started = await startGalleryServer(dir, { port: 0, open: false });
    server = started.server;
    assert.equal((await fetch(started.url + 'manifest.json')).status, 404);
    assert.equal((await fetch(started.url + '../package.json')).status, 404);
    assert.equal((await fetch(started.url, { method: 'POST' })).status, 405);
    browser = await launchBrowser();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(started.url).origin
      ? route.continue() : (errors.push('External request'), route.abort()));
    await page.goto(started.url);
    assert.equal(await page.locator('.card').count(), 1);
    await page.locator('#search').fill('page');
    manifest.bookmarks.push({ title: 'Second page', url: 'https://example.test/second', folderPath: 'Test', status: 'success' });
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 2, { }, { timeout: 12000 });
    assert.equal(await page.locator('#search').inputValue(), 'page');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
