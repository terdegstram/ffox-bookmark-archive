import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDeadline } from '../src/deadline.js';
import { waitForVisualReady } from '../src/readiness.js';

test('an unresolved page operation has a finite deadline', async () => {
  await assert.rejects(withDeadline(() => new Promise(() => {}), 20, 'Blocked page'), { name: 'TimeoutError' });
  assert.equal(await withDeadline(async () => 42, 100), 42);
});

test('readiness cannot hang in a consent callback or page evaluation', async () => {
  const page = { evaluate: () => new Promise(() => {}) };
  const consent = await waitForVisualReady(page, 40, () => new Promise(() => {}));
  assert.equal(consent.ready, false);
  assert.deepEqual(consent.reasons, ['consent_inspection_timeout']);
  const visual = await waitForVisualReady(page, 40);
  assert.equal(visual.ready, false);
  assert.deepEqual(visual.reasons, ['visual_inspection_timeout']);
});
