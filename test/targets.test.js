import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectTargets, normalizeHttpUrl } from '../src/targets.js';

test('dry-run URL is normalized and limited to HTTP(S)', () => {
  assert.equal(normalizeHttpUrl('https://example.test'), 'https://example.test/');
  assert.throws(() => normalizeHttpUrl('file:///private'), /HTTP/);
});
const folders = [
  { name: 'A', path: 'A', bookmarks: [{ guid: 'one', title: 'Original', url: 'https://example.test/', position: 4 }] },
  { name: 'B', path: 'B', bookmarks: [{ guid: 'two', title: 'Second', url: 'https://other.test/', position: 2 }] }
];
test('folderless URL finds bookmark and retains its metadata', () => {
  const { targets } = selectTargets(folders, undefined, 'https://other.test');
  assert.equal(targets.length, 1);
  assert.equal(targets[0].guid, 'two');
  assert.equal(targets[0].folderPath, 'B');
  assert.equal(targets[0].position, 2);
});
test('unbookmarked URL gets stable standalone identity; explicit folder still restricts', () => {
  const first = selectTargets(folders, undefined, 'https://new.test').targets[0];
  assert.equal(first.folderPath, 'Direct URLs');
  assert.equal(selectTargets([], undefined, 'https://new.test/').targets[0].guid, first.guid);
  assert.throws(() => selectTargets(folders, 'A', 'https://other.test/'), /not found/);
  assert.throws(() => selectTargets([], undefined, 'file:///secret'), /HTTP/);
  assert.throws(() => selectTargets([], undefined, undefined), /requires/);
});
