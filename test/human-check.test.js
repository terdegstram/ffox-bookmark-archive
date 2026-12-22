import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser } from '../src/browser.js';
import { waitForPageState } from '../src/page-state.js';

test('human check click is headed-only, bounded, and excludes unrelated checkboxes', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    const html = '<title>Just a moment</title><body>Verify you are human<label><input type="checkbox">Verify you are human</label></body>';
    await page.setContent(html);
    let clicks = 0;
    await waitForPageState(page, () => null, 200, () => {}, { onHumanClick: () => clicks++ });
    assert.equal(clicks, 0);
    assert.equal(await page.getByRole('checkbox').isChecked(), false);

    await page.evaluate(() => document.querySelector('input').addEventListener('click', (e) => {
      e.target.checked = false; // Simulate a verification that refuses the click.
    }));
    const refused = await waitForPageState(page, () => null, 1200, () => {}, {
      headed: true, onHumanClick: () => clicks++
    });
    assert.equal(clicks, 1);
    assert.equal(refused.challenge, true);
    assert.equal(refused.humanCheckClick, 'clicked'); // Click != successful verification.

    await page.setContent('<title>Just a moment</title><body>Verify you are human<label><input type="checkbox">Buy product</label></body>');
    const unrelated = await waitForPageState(page, () => null, 200, () => {}, { headed: true });
    assert.equal(unrelated.humanCheckClick, 'not_attempted');
    assert.equal(await page.getByRole('checkbox').isChecked(), false);

    // Fulfilled locally: no request is sent to Cloudflare or any other site.
    await page.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<label><input type="checkbox" onclick="parent.postMessage(\'verified\',\'*\')">Verify you are human</label>'
    }));
    await page.setContent(`<title>Just a moment</title><body>Verify you are human
      <iframe src="https://challenges.cloudflare.com/local-fixture"></iframe>
      <script>addEventListener('message',e=>{if(e.data==='verified'){document.title='Product';document.body.innerHTML='<h1>Product details</h1>';}})</script></body>`);
    const resolved = await waitForPageState(page, () => null, 3000, () => {}, { headed: true });
    assert.equal(resolved.humanCheckClick, 'clicked');
    assert.equal(resolved.challenge, false);
    assert.equal(resolved.title, 'Product');
  } finally {
    await browser.close();
  }
});
