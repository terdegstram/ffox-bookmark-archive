import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { exportApproved } from '../src/removal-review.js';

test('exports only approved, unchanged Firefox bookmark identities', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-export-'));
  try {
    const item = { guid: 'Abcdef123456', url: 'https://example.test/', title: 'Example',
      removalReview: { state: 'approved', url: 'https://example.test/', reason: 'http_403', checkedAt: '2026' } };
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [
      item, { ...item, guid: 'Changed12345', url: 'https://changed.test/' },
      { ...item, guid: 'Pending12345', removalReview: { ...item.removalReview, state: 'pending' } },
      { ...item, guid: 'url-' + 'a'.repeat(64) }
    ] }));
    const exported = await exportApproved(dir);
    assert.equal(exported.bookmarks.length, 1);
    assert.equal(exported.bookmarks[0].guid, item.guid);
    assert.equal(exported.bookmarks[0].url, item.url);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('addon checks exact GUID and URL again before removing, never folders', async () => {
  const source = await fs.readFile(new URL('../addon/review.js', import.meta.url), 'utf8');
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(source, sandbox);
  const { parseRemovalList, currentBookmark, removeSelected } = sandbox.module.exports;
  const data = { format: 'firefox-bookmark-removal-list', version: 1, bookmarks: [
    { guid: 'Abcdef123456', url: 'https://example.test/', title: 'Example' },
    { guid: 'Changed12345', url: 'https://example.test/old' },
    { guid: 'Folder123456', url: 'https://example.test/folder' }
  ] };
  const items = parseRemovalList(JSON.stringify(data));
  const nodes = {
    Abcdef123456: { id: 'Abcdef123456', url: items[0].url },
    Changed12345: { id: 'Changed12345', url: 'https://example.test/new' },
    Folder123456: { id: 'Folder123456', type: 'folder' }
  };
  const removed = [];
  const api = { bookmarks: { get: async id => nodes[id] ? [nodes[id]] : [], remove: async id => removed.push(id) } };
  assert.equal(await currentBookmark(api, items[1]), null);
  const results = await removeSelected(api, items);
  assert.deepEqual(removed, ['Abcdef123456']);
  assert.equal(results[1].result, 'changed_or_missing');
  assert.equal(results[2].result, 'changed_or_missing');
  assert.throws(() => parseRemovalList(JSON.stringify({ ...data, bookmarks: [data.bookmarks[0], data.bookmarks[0]] })));
});
