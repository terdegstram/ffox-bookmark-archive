import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite, renameWithRetry } from '../src/storage.js';

const blocked = code => Object.assign(new Error('locked'), { code });
test('Windows transient rename errors retry and then succeed', async () => {
  let calls = 0; const delays = [];
  await renameWithRetry('from', 'to', {
    platform: 'win32', delays: [1, 2, 3], wait: async ms => delays.push(ms),
    rename: async () => { calls++; if (calls < 3) throw blocked('EPERM'); }
  });
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1, 2]);
});
test('non-transient and non-Windows errors do not retry', async () => {
  for (const [platform, code] of [['win32', 'ENOSPC'], ['linux', 'EPERM']]) {
    let calls = 0;
    await assert.rejects(renameWithRetry('a', 'b', { platform, wait: async () => {},
      rename: async () => { calls++; throw blocked(code); } }));
    assert.equal(calls, 1);
  }
});
test('persistent failure leaves old file and flushed temporary data', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-rename-'));
  try {
    const file = path.join(dir, 'manifest.json');
    await fs.writeFile(file, 'old');
    let calls = 0;
    await assert.rejects(atomicWrite(file, 'new', {
      platform: 'win32', delays: [1, 1], wait: async () => {},
      rename: async () => { calls++; throw blocked('EPERM'); }
    }), /pending data retained/);
    assert.equal(calls, 3);
    assert.equal(await fs.readFile(file, 'utf8'), 'old');
    const files = await fs.readdir(dir);
    const temp = files.find(name => name.endsWith('.tmp'));
    assert.ok(temp);
    assert.equal(await fs.readFile(path.join(dir, temp), 'utf8'), 'new');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
