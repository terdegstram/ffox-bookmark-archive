import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removedPageReason, deletionReason } from '../src/removed-page.js';

test('removed listing accepts zero to two whole words and not longer sequences', () => {
  for (const text of ['Обявата е била изтрита', 'Обява 123 е била изтрита.', 'ОБЯВАТА НОМЕР 123 Е БИЛА ИЗТРИТА']) {
    assert.equal(removedPageReason({ text }), 'listing_deleted');
  }
  assert.equal(removedPageReason({ text: 'Обявата с този номер е била изтрита' }), null);
  assert.equal(removedPageReason({ text: 'Обявата е била изтритаXYZ' }), null);
});

test('403 must be actual response or standalone opening error message; final result wins', () => {
  assert.equal(removedPageReason({ httpStatus: 403 }), 'http_403');
  assert.equal(removedPageReason({ title: '403 Forbidden' }), 'message_403');
  assert.equal(removedPageReason({ text: 'HTTP Error 403\nAccess denied' }), 'message_403');
  assert.equal(removedPageReason({ title: 'Camera model 403', text: 'Price: 403 EUR' }), null);
  assert.equal(deletionReason({ status: 'success', httpStatus: 200, attemptHistory: [{ httpStatus: 403 }] }), null);
  assert.equal(deletionReason({ status: 'challenge', httpStatus: 403 }), 'http_403');
  assert.equal(deletionReason({ status: 'http_error', httpStatus: 404 }), null);
  assert.equal(deletionReason({ status: 'interrupted', httpStatus: 403 }), null);
});
