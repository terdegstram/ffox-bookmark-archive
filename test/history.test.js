import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendCheck } from '../src/history.js';
import { preserveSuccessfulCapture } from '../src/storage.js';

test('success, failure and later success retain all checks and image references', () => {
  const url = 'https://example.test/';
  const base = { guid: 'a', url, status: 'success', scannedAt: '2020', screenshot: 'old.png' };
  const failed = appendCheck(base, preserveSuccessfulCapture(base, {
    guid: 'a', url, status: 'http_error', httpStatus: 403, scannedAt: '2021',
    screenshot: null, diagnosticScreenshot: 'diagnostic.png'
  }));
  const updated = appendCheck(failed, preserveSuccessfulCapture(failed, {
    guid: 'a', url, status: 'success', scannedAt: '2022', screenshot: 'new.png'
  }));
  assert.deepEqual(updated.checkHistory.map(c => c.status), ['success', 'http_error', 'success']);
  assert.deepEqual(updated.checkHistory.map(c => c.screenshot), ['old.png', null, 'new.png']);
  assert.equal(updated.checkHistory[1].diagnosticScreenshot, 'diagnostic.png');
  assert.equal(updated.lastSuccessful.screenshot, 'old.png');
  assert.equal(base.checkHistory, undefined);
});

test('legacy last successful and current check are migrated once, source is explicit', () => {
  const previous = { guid: 'x', url: 'https://example.test/', status: 'http_error',
    scannedAt: '2024', lastSuccessful: { screenshot: 'old.png', scannedAt: '2023' } };
  const first = appendCheck(previous, { ...previous, status: 'success', screenshot: 'new.png' }, 'comparison');
  assert.deepEqual(first.checkHistory.map(c => c.source), ['legacy', 'legacy', 'comparison']);
  const second = appendCheck(first, { ...first, status: 'timeout', screenshot: null }, 'comparison');
  assert.equal(second.checkHistory.length, 4);
  assert.equal(second.checkHistory[0].screenshot, 'old.png');
  assert.throws(() => appendCheck({ checkHistory: {} }, {}), /Invalid/);
});
