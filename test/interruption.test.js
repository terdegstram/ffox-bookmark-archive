import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { scanBookmarks } from '../src/scanner.js';
import { openManifestStore } from '../src/storage.js';
import { readGalleryItems } from '../src/gallery.js';

for (const scenario of ['network', 'interrupt']) {
  test(`${scenario}: stops at current bookmark, keeps archive, and releases writer lock`, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-stop-'));
    const screenshot = `screenshots/${'a'.repeat(64)}.png`;
    const first = { guid: 'first', title: 'First', url: 'https://example.test/one', status: 'success', screenshot, scannedAt: '2020-01-01', cookieSource: 'none' };
    const next = { guid: 'next', title: 'Next', url: 'https://example.test/two' };
    const controller = new AbortController();
    let navigations = 0;
    try {
      await fs.mkdir(path.join(dir, 'screenshots'));
      await fs.writeFile(path.join(dir, screenshot), 'original-image-bytes');
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [first] }));
      await scanBookmarks({ folders: [{ name: 'Test', path: 'Test', bookmarks: [first, next] }],
        folderPath: 'Test', outputDir: dir, timeoutMs: 1000, delayMs: 0, limit: 2, force: true,
        signal: controller.signal,
        onProgress: phase => {
          if (phase !== 'loading') return;
          navigations++;
          if (scenario === 'network') throw new Error('net::ERR_INTERNET_DISCONNECTED');
          controller.abort();
        }
      });
      assert.equal(navigations, 1); // No real navigation occurred in either fixture.
      const stored = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
      assert.equal(stored.run.status, scenario === 'network' ? 'network_unavailable' : 'interrupted');
      assert.equal(stored.bookmarks.length, 1);
      assert.equal(stored.bookmarks[0].lastSuccessful.screenshot, screenshot);
      assert.equal(await fs.readFile(path.join(dir, screenshot), 'utf8'), 'original-image-bytes');
      assert.equal((await readGalleryItems(dir))[0].image, screenshot);
      const reopened = await openManifestStore(dir); await reopened.close();
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
}
