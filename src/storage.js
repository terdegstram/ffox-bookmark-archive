import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export function validateManifest(value) {
  if (!value || !Array.isArray(value.bookmarks)) throw new Error('Manifest must contain a bookmarks array');
  const guids = new Set();
  for (const item of value.bookmarks) {
    if (!item || typeof item.guid !== 'string' || !item.guid || typeof item.url !== 'string' || guids.has(item.guid)) {
      throw new Error('Manifest has an invalid or duplicate bookmark');
    }
    if (item.checkHistory !== undefined && !Array.isArray(item.checkHistory)) {
      throw new Error(`Manifest has invalid check history for bookmark ${item.guid}`);
    }
    guids.add(item.guid);
  }
  return value;
}

export async function renameWithRetry(from, to, {
  rename = fs.rename, wait = sleep, platform = process.platform,
  delays = [100, 200, 400, 800, 1000, 1000, 1000]
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try { await rename(from, to); return; }
    catch (error) {
      if (platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= delays.length) throw error;
      if (attempt === 0) console.warn(`File temporarily unavailable; retrying atomic rename: ${to}`);
      await wait(delays[attempt]);
    }
  }
}

export async function atomicWrite(file, text, renameOptions) {
  const temp = `${file}.${randomUUID()}.tmp`;
  let handle;
  let flushed = false;
  let committed = false;
  try {
    handle = await fs.open(temp, 'wx');
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close(); handle = undefined;
    flushed = true;
    // Never delete the destination first. Failure leaves the old file intact.
    await renameWithRetry(temp, file, renameOptions);
    committed = true;
  } catch (error) {
    if (flushed && !committed) {
      error.message += `; the previous file was not removed. Flushed pending data retained at ${temp}. Inspect before recovery.`;
    }
    throw error;
  } finally {
    await handle?.close().catch(() => {});
    if (!flushed || committed) await fs.unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function flushImage(file) {
  const handle = await fs.open(file, 'r+');
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function recoverWriterLock(outputDir) {
  const file = path.join(outputDir, '.scan.lock');
  const owner = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!Number.isInteger(owner.pid) || owner.pid < 1) throw new Error('Invalid lock owner; inspect the lock manually.');
  try {
    process.kill(owner.pid, 0);
    throw new Error(`Writer PID ${owner.pid} is still running. Stop it first; the lock was not changed.`);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  const archived = `${file}.recovered.${randomUUID()}`;
  await fs.rename(file, archived);
  console.log(`Stale lock for stopped PID ${owner.pid} moved to ${archived}. Resume the scan with the same options.`);
}

async function readOptional(file) {
  try { return await fs.readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function openManifestStore(outputDir) {
  await fs.mkdir(outputDir, { recursive: true });
  const file = path.join(outputDir, 'manifest.json');
  const lockPath = path.join(outputDir, '.scan.lock');
  const token = randomUUID();
  let lock;
  try { lock = await fs.open(lockPath, 'wx'); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(`Results are locked: ${lockPath}. Another writer may be running. After a crash, verify that the old scanner has stopped before moving this lock file aside.`);
  }
  const close = async () => {
    await lock?.close(); lock = undefined;
    const owner = await readOptional(lockPath);
    if (owner && JSON.parse(owner).token === token) await fs.unlink(lockPath);
  };
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, token, startedAt: new Date().toISOString() }));
    await lock.sync();
    let previous = await readOptional(file);
    let manifest;
    if (previous === null) {
      const backup = await readOptional(`${file}.bak`);
      let images = [];
      try { images = await fs.readdir(path.join(outputDir, 'screenshots')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (backup !== null || images.some(name => name.endsWith('.png'))) {
        throw new Error('Manifest is missing but existing archive data remains. Recover the catalog before scanning; it will not be replaced with an empty one.');
      }
      manifest = { scannedAt: null, bookmarks: [] };
    } else {
      try { manifest = validateManifest(JSON.parse(previous)); }
      catch (error) { throw new Error(`Invalid manifest ${file}: ${error.message}. Original retained; inspect manifest.json.bak or recovery copies.`); }
    }
    return {
      manifest, close,
      async save(value) {
        validateManifest(value);
        const current = await readOptional(file);
        if (current !== previous) throw new Error('Manifest changed outside the locked scanner. Stopping rather than overwriting it.');
        const text = `${JSON.stringify(value, null, 2)}\n`;
        if (previous !== null) await atomicWrite(`${file}.bak`, previous);
        await atomicWrite(file, text);
        previous = text;
      }
    };
  } catch (error) {
    await close();
    throw error;
  }
}

// Keep the last good capture reachable even when a new check fails. Each actual
// capture also has its own filename; previous images are never overwritten.
export function preserveSuccessfulCapture(previous, result) {
  const sameUrl = previous?.url === result.url;
  const old = sameUrl && previous?.status === 'success' && previous.screenshot
    ? { screenshot: previous.screenshot, scannedAt: previous.scannedAt, title: previous.pageTitle ?? previous.title }
    : sameUrl ? previous?.lastSuccessful : undefined;
  return old ? { ...result, lastSuccessful: old } : result;
}
