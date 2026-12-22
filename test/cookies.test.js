import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { readFirefoxCookies, importFirefoxCookies } from '../src/cookies.js';
import { launchBrowser } from '../src/browser.js';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('reads committed WAL cookies, preserves attributes and sends them to a matching host', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ffox-cookie-test-'));
  const db = new Database(path.join(dir, 'cookies.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE moz_cookies (name TEXT, value TEXT, host TEXT, path TEXT,
    expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER, originAttributes TEXT)`);
  const insert = db.prepare('INSERT INTO moz_cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const future = Math.floor(Date.now() / 1000) + 3600;
  insert.run('session', 'fixture-only', '127.0.0.1', '/', future, 0, 1, 1, '');
  insert.run('secure', 'fixture-only', '.example.com', '/private', future, 1, 1, 2, '');
  insert.run('milliseconds', 'fixture-only', '.example.com', '/', future * 1000, 1, 0, 0, '');
  insert.run('expired', 'old', '127.0.0.1', '/', 1, 0, 0, 0, '');
  insert.run('container', 'isolated', '127.0.0.1', '/', future, 0, 0, 0, '^userContextId=1');
  insert.run('partitioned', 'isolated', '127.0.0.1', '/', future, 0, 0, 0, '^partitionKey=%28https%2Cexample.com%29');
  const server = createServer((req, res) => res.end(req.headers.cookie ?? ''));
  let browser;
  try {
    const result = readFirefoxCookies(dir);
    assert.equal(result.cookies.length, 3);
    assert.equal(result.cookies.find((c) => c.name === 'milliseconds').expires, future);
    assert.deepEqual(result.skipped, { expired: 1, isolated: 2, invalid: 0 });
    assert.deepEqual(result.cookies.find((c) => c.name === 'secure'), {
      name: 'secure', value: 'fixture-only', domain: '.example.com', path: '/private',
      expires: future, secure: true, httpOnly: true, sameSite: 'Strict'
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    browser = await launchBrowser();
    const context = await browser.newContext();
    const report = await importFirefoxCookies(context, dir);
    assert.equal(report.imported, 3);
    assert.equal(report.rejected, 0);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(await page.locator('body').innerText(), 'session=fixture-only');
    assert.equal(await page.evaluate(() => document.cookie), ''); // HttpOnly remains hidden.
    await context.close();
  } finally {
    await browser?.close();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
