import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser } from '../src/browser.js';
import { waitForVisualReady } from '../src/readiness.js';

test('visual readiness handles disappearing, persistent and peripheral loaders', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent('<main><div class="spinner">Loading...</div></main>');
    const stuck = await waitForVisualReady(page, 1000);
    assert.equal(stuck.ready, false);
    assert.ok(stuck.reasons.includes('visible_loader'));

    await page.setContent('<main><div class="spinner">Loading...</div></main>');
    await page.evaluate(() => setTimeout(() => {
      document.querySelector('main').innerHTML = '<h1>Product</h1><p>Loaded description</p>';
    }, 700));
    const loaded = await waitForVisualReady(page, 5000);
    assert.equal(loaded.ready, true);
    assert.ok(loaded.waitedMs >= 1500);

    await page.setContent(`<main><h1>Product</h1><p>${'Real product content. '.repeat(30)}</p>
      <div class="loader" style="display:none">Loading</div>
      <div class="download">Download manual</div></main>
      <div role="progressbar" style="position:fixed;bottom:0;right:0;width:20px;height:20px">...</div>`);
    assert.equal((await waitForVisualReady(page, 4000)).ready, true);
    await page.setContent('<main></main>');
    const empty = await waitForVisualReady(page, 600);
    assert.equal(empty.ready, false);
    assert.ok(empty.reasons.includes('empty_content'));
  } finally {
    await browser.close();
  }
});
