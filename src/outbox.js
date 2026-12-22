import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWrite } from './storage.js';

export function createOutbox(archiveDir, apiUrl, token) {
  const address = new URL(apiUrl);
  if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1' || address.username || address.password ||
      (address.pathname !== '/' && address.pathname !== '/api/ingest') || address.search || address.hash) {
    throw new Error('--api-url must be a local http://127.0.0.1:PORT/ address');
  }
  if (!token || Buffer.byteLength(token) < 32) throw new Error('FFOX_INGEST_TOKEN must contain at least 32 bytes');
  address.pathname = '/api/ingest';
  const dir = path.join(archiveDir, '.scanner-outbox');
  let retryAfter = 0;
  return {
    dir,
    async enqueue(bookmark, result, stagingDir) {
      const id = result.checkHistory.at(-1).id;
      const imagePath = result.screenshot ?? result.diagnosticScreenshot;
      const image = imagePath ? await fs.readFile(path.join(stagingDir, imagePath)) : null;
      if (image && image.length > 16 * 1024 * 1024) throw new Error('Screenshot exceeds API limit; local scan retained, sending paused.');
      const payload = {
        id, bookmark: { guid: bookmark.guid, url: bookmark.url, title: bookmark.title,
          folderPath: bookmark.folderPath, position: bookmark.position },
        result: { status: result.status, scannedAt: result.scannedAt, httpStatus: result.httpStatus ?? null,
          error: result.error ?? null, pageTitle: result.pageTitle ?? null, finalUrl: result.finalUrl ?? null,
          browserMode: result.browserMode ?? null },
        pngBase64: image?.toString('base64') ?? null
      };
      await fs.mkdir(dir, { recursive: true });
      await atomicWrite(path.join(dir, `${id}.json`), JSON.stringify(payload));
    },
    async flush() {
      if (Date.now() < retryAfter) return false;
      let files;
      try { files = (await fs.readdir(dir)).filter(name => /^[a-f0-9-]{36}\.json$/i.test(name)).sort(); }
      catch (error) { if (error.code === 'ENOENT') return true; throw error; }
      for (const name of files) {
        const file = path.join(dir, name);
        // Read as text and send unchanged: retries retain exactly the same payload.
        const body = await fs.readFile(file, 'utf8');
        try {
          const response = await fetch(address, { method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Ingest-Token': token },
            body, signal: AbortSignal.timeout(10000) });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const receipt = await response.json();
          if (!receipt.accepted || receipt.id !== name.slice(0, -5)) throw new Error('Invalid receipt');
          await fs.unlink(file); // Only after validated server commit acknowledgement.
          console.log(`DELIVERED ${receipt.id}${receipt.duplicate ? ' (already received)' : ''}`);
        } catch (error) {
          retryAfter = Date.now() + 30000;
          console.error(`Delivery paused (${error.message}); queued results remain in ${dir}. Retry in 30 seconds or restart.`);
          return false;
        }
      }
      return true;
    }
  };
}
