import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstPerDomain, prepareDomains, waitForBrowserClose } from '../src/prepare-domains.js';
import { launchPersistentContext } from '../src/browser.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('first-per-domain preserves first occurrence and groups Facebook frontends', () => {
  const items = ['https://www.facebook.com/one','https://m.facebook.com/two','https://example.test/a','https://example.test/b','https://other.test/a'].map(url => ({ url }));
  assert.deepEqual(firstPerDomain(items), [items[0], items[2], items[4]]);
});

test('manual-close wait has no dwell timer and finishes when the browser closes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-manual-close-'));
  let context;
  try {
    context = await launchPersistentContext(undefined, { profilePath: dir, headed: true });
    let finished = false;
    const waiting = waitForBrowserClose(context).then(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(finished, false);
    await context.close();
    await waiting;
    assert.equal(finished, true);
  } finally {
    await context?.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('preparation waits automatically and preserves site state', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-prepare-'));
  const server = createServer((req, res) => res.end('<h1>Local consent fixture</h1><script>setTimeout(()=>localStorage.setItem("manual-agree","yes"),100)</script>'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  let context;
  try {
    await prepareDomains([{ url }], { profilePath: dir, challengeWaitMs: 500 });
    context = await launchPersistentContext(undefined, { profilePath: dir });
    const page = await context.newPage();
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Read persisted state only</h1>' }));
    await page.goto(url);
    assert.equal(await page.evaluate(() => localStorage.getItem('manual-agree')), 'yes');
  } finally {
    await context?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
