import { test } from 'node:test';
import assert from 'node:assert/strict';
import { navigate } from '../src/navigation.js';

test('retries response-code navigation failure once after a pause', async () => {
  let calls = 0;
  let retries = 0;
  const pauses = [];
  const response = { status: () => 200 };
  const page = {
    goto: async () => {
      if (++calls === 1) throw new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE');
      return response;
    },
    waitForTimeout: async (ms) => pauses.push(ms)
  };
  assert.equal(await navigate(page, 'https://example.test', 1000, () => retries++), response);
  assert.equal(calls, 2);
  assert.equal(retries, 1);
  assert.deepEqual(pauses, [5000]);
});

test('persistent failures stop after two attempts', async () => {
  let calls = 0;
  const page = {
    goto: async () => { calls++; throw new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE'); },
    waitForTimeout: async () => {}
  };
  await assert.rejects(navigate(page, 'https://example.test', 1000));
  assert.equal(calls, 2);
});

test('explicit HTTP 403 is returned without a retry', async () => {
  const response = { status: () => 403 };
  const page = { goto: async () => response, waitForTimeout: () => assert.fail('unexpected retry') };
  assert.equal(await navigate(page, 'https://example.test', 1000), response);
});
