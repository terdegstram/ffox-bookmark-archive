import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { launchBrowser } from '../src/browser.js';
import { waitForPageState } from '../src/page-state.js';

test('waits for a 403 challenge to navigate and uses the new HTTP status', async () => {
  const server = createServer((req, res) => {
    const challenge = req.url === '/challenge';
    res.writeHead(challenge ? 403 : 200, { 'Content-Type': 'text/html' });
    res.end(challenge
      ? '<title>Just a moment</title><body>Verify you are human<script>setTimeout(()=>location.href="/product",500)</script></body>'
      : '<title>Product</title><body>Product details</body>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    let response;
    page.on('response', (r) => {
      if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) response = r;
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/challenge`);
    let waits = 0;
    const state = await waitForPageState(page, () => response, 5000, () => waits++);
    assert.equal(waits, 1);
    assert.equal(state.httpStatus, 200);
    assert.equal(state.title, 'Product');
    assert.equal(state.challenge, false);
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
