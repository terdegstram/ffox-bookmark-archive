import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDomainPause } from '../src/domain-pause.js';
import { navigate } from '../src/navigation.js';

test('rests five seconds after each 30 navigations, including Facebook subdomains', async () => {
  let clock = 0;
  const sleeps = [];
  const pause = createDomainPause(2000, {
    now: () => clock, sleep: async (ms) => { sleeps.push(ms); clock += ms; }
  });
  const urls = ['https://www.facebook.com/a', 'https://m.facebook.com/b', 'https://facebook.com/c'];
  for (let i = 0; i < 61; i++) {
    const url = urls[i % urls.length];
    const before = clock;
    await pause.before(url);
    assert.equal(clock - before, i === 0 ? 0 : i % 30 === 0 ? 5000 : 2000);
    pause.after(url);
    pause.after(url); // Final capture completion does not double-count a visit.
  }
  const before = clock;
  await pause.before('https://example.test/');
  assert.equal(clock, before);
  assert.equal(sleeps.filter(ms => ms === 5000).length, 2);
});

test('enforces minimum after failures and across browser modes, even with delay zero', async () => {
  let clock = 0;
  const sleeps = [];
  const pause = createDomainPause(0, {
    now: () => clock,
    sleep: async (ms) => { sleeps.push(ms); clock += ms; }
  });
  const starts = [];
  const failed = { goto: async () => { starts.push(clock); clock += 300; throw new Error('blocked'); } };
  const visible = { goto: async () => { starts.push(clock); return { status: () => 200 }; } };
  await assert.rejects(navigate(failed, 'https://www.example.test/a', 1000, undefined, pause));
  await navigate(visible, 'http://example.test/b', 1000, undefined, pause);
  assert.deepEqual(starts, [0, 2300]);
  assert.deepEqual(sleeps, [2000]);
  await pause.before('https://another.test');
  assert.equal(sleeps.length, 1);
  clock += 1000;
  await pause.before('https://example.test/c');
  assert.equal(sleeps[1], 1000);
});

test('longer configured pause is respected on navigation retries', async () => {
  let clock = 0;
  const starts = [];
  const pause = createDomainPause(7000, {
    now: () => clock, sleep: async (ms) => { clock += ms; }
  });
  const page = {
    goto: async () => {
      starts.push(clock);
      if (starts.length === 1) throw new Error('net::ERR_HTTP_RESPONSE_CODE_FAILURE');
      return {};
    },
    waitForTimeout: async (ms) => { clock += ms; }
  };
  await navigate(page, 'https://example.test', 1000, undefined, pause);
  assert.deepEqual(starts, [0, 7000]);
});
