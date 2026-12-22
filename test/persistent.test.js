import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { launchPersistentContext } from '../src/browser.js';

test('persistent profile retains cookies and localStorage across headless/headed restarts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-perma-'));
  const server = createServer((req, res) => res.end('<h1>Local fixture</h1>'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  let context;
  try {
    context = await launchPersistentContext(undefined, { profilePath: dir });
    const page = await context.newPage();
    await page.goto(url);
    await page.evaluate(() => {
      document.cookie = 'consent=accepted; Max-Age=86400; Path=/';
      localStorage.setItem('consent', 'accepted');
    });
    await context.close();
    context = await launchPersistentContext(undefined, { profilePath: dir, headed: true });
    const visible = await context.newPage();
    await visible.goto(url);
    assert.match(await visible.evaluate(() => document.cookie), /consent=accepted/);
    assert.equal(await visible.evaluate(() => localStorage.getItem('consent')), 'accepted');
    await visible.evaluate(() => localStorage.setItem('headed-change', 'retained'));
    await context.close();
    context = await launchPersistentContext(undefined, { profilePath: dir });
    const again = await context.newPage();
    await again.goto(url);
    assert.equal(await again.evaluate(() => localStorage.getItem('headed-change')), 'retained');
  } finally {
    await context?.close().catch(() => {});
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
