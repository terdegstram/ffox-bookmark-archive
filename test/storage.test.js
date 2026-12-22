import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { openManifestStore, preserveSuccessfulCapture, recoverWriterLock } from '../src/storage.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('abrupt writer termination leaves committed catalog readable and recoverable lock', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-crash-'));
  let child;
  try {
    const store = await openManifestStore(dir);
    const original = { bookmarks: [{ guid: 'safe', url: 'https://example.test/', status: 'success' }] };
    await store.save(original);
    await store.close();
    const moduleUrl = new URL('../src/storage.js', import.meta.url).href;
    child = spawn(process.execPath, ['--input-type=module', '-e', `
      import {openManifestStore} from ${JSON.stringify(moduleUrl)};
      import fs from 'node:fs/promises';
      const dir = process.argv[1];
      await openManifestStore(dir);
      await fs.writeFile(dir + '/manifest.json.crash-fixture.tmp', '{partial');
      process.send('ready');
      setInterval(()=>{},1000);
    `, dir], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    await once(child, 'message');
    await assert.rejects(recoverWriterLock(dir), /still running/);
    const exited = once(child, 'exit'); child.kill(); await exited;
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')), original);
    await assert.rejects(openManifestStore(dir), /locked/);
    await recoverWriterLock(dir);
    const resumed = await openManifestStore(dir);
    assert.deepEqual(resumed.manifest, original);
    await resumed.close();
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('invalid or missing catalog is never silently replaced', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-store-'));
  try {
    const file = path.join(dir, 'manifest.json');
    await fs.writeFile(file, '{broken');
    await assert.rejects(openManifestStore(dir), /Invalid manifest/);
    assert.equal(await fs.readFile(file, 'utf8'), '{broken');
    await fs.unlink(file);
    await fs.writeFile(file + '.bak', '{"bookmarks":[]}');
    await assert.rejects(openManifestStore(dir), /Recover the catalog/);
    assert.equal(await fs.readFile(file + '.bak', 'utf8'), '{"bookmarks":[]}');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('exclusive writer, durable previous version and foreign edits', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-store-'));
  let store;
  try {
    store = await openManifestStore(dir);
    await assert.rejects(openManifestStore(dir), /locked/);
    const before = { bookmarks: [{ guid: 'one', url: 'https://example.test/', status: 'success' }] };
    await store.save(before);
    await store.save({ ...before, run: { status: 'interrupted' } });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'manifest.json.bak'), 'utf8')), before);
    // A partial orphaned temp file (e.g. power loss before rename) is never loaded.
    await fs.writeFile(path.join(dir, 'manifest.json.abandoned.tmp'), '{partial');
    await store.close();
    store = await openManifestStore(dir);
    assert.equal(store.manifest.bookmarks.length, 1);
    assert.equal(store.manifest.run.status, 'interrupted');
    await fs.writeFile(path.join(dir, 'manifest.json'), '{foreign-change');
    await assert.rejects(store.save(before), /changed outside/);
    assert.equal(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'), '{foreign-change');
  } finally { await store?.close(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('failure retains last successful capture without confusing latest check status', () => {
  const old = { guid: 'a', url: 'https://example.test/', status: 'success', screenshot: 'old.png', scannedAt: '2020-01-01' };
  const failed = preserveSuccessfulCapture(old, { guid: 'a', url: old.url, status: 'network_unavailable', screenshot: null });
  assert.equal(failed.status, 'network_unavailable');
  assert.equal(failed.lastSuccessful.screenshot, 'old.png');
  assert.equal(preserveSuccessfulCapture(failed, { url: old.url, status: 'interrupted' }).lastSuccessful.screenshot, 'old.png');
  assert.equal(preserveSuccessfulCapture(old, { url: 'https://other.test/', status: 'error' }).lastSuccessful, undefined);
});
