import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { appendCheck } from './history.js';
import { openManifestStore, preserveSuccessfulCapture, flushImage } from './storage.js';
import { reviewForResult } from './removal-review.js';
import { deferChallenge } from './deferred-domains.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const STATUSES = new Set(['success', 'http_error', 'challenge', 'timeout', 'loading_timeout', 'navigation_error', 'network_unavailable', 'interrupted', 'removed', 'error']);
export const MAX_INGEST_BYTES = 24 * 1024 * 1024;

function validate(payload) {
  if (!payload || typeof payload !== 'object' || !UUID.test(payload.id ?? '')) throw new Error('Invalid result ID');
  const b = payload.bookmark, r = payload.result;
  if (!b || typeof b.guid !== 'string' || !b.guid || b.guid.length > 100 || typeof b.url !== 'string' || b.url.length > 8192) throw new Error('Invalid bookmark');
  const parsed = new URL(b.url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid bookmark URL');
  for (const [key, max] of [['title', 4096], ['folderPath', 4096]]) {
    if (b[key] !== undefined && (typeof b[key] !== 'string' || b[key].length > max)) throw new Error('Invalid bookmark metadata');
  }
  if (b.position !== undefined && (!Number.isSafeInteger(b.position) || b.position < 0)) throw new Error('Invalid position');
  if (!r || !STATUSES.has(r.status) || typeof r.scannedAt !== 'string' || !Number.isFinite(Date.parse(r.scannedAt))) throw new Error('Invalid result');
  if (r.httpStatus != null && (!Number.isInteger(r.httpStatus) || r.httpStatus < 100 || r.httpStatus > 599)) throw new Error('Invalid HTTP status');
  for (const key of ['error', 'pageTitle', 'finalUrl', 'browserMode']) {
    if (r[key] != null && (typeof r[key] !== 'string' || r[key].length > 8192)) throw new Error('Invalid result metadata');
  }
  if (payload.pngBase64 != null && (typeof payload.pngBase64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload.pngBase64))) throw new Error('Invalid image encoding');
  const image = payload.pngBase64 == null ? null : Buffer.from(payload.pngBase64, 'base64');
  if (image && (image.length > 16 * 1024 * 1024 || image.length < 8 || !image.subarray(0, 8).equals(PNG))) throw new Error('Invalid PNG image');
  if (r.status === 'success' && !image) throw new Error('Successful result requires a PNG image');
  return { b, r, image };
}

export async function ingestResult(outputDir, payload) {
  const { b, r, image } = validate(payload);
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const store = await openManifestStore(outputDir);
  try {
    const manifest = store.manifest;
    for (const item of manifest.bookmarks) {
      const found = item.checkHistory?.find(check => check.ingestId === payload.id);
      if (found) {
        if (found.ingestFingerprint !== fingerprint) throw new Error('Result ID already used for different content');
        return { accepted: true, duplicate: true, id: payload.id };
      }
    }
    const previous = manifest.bookmarks.find(item => item.guid === b.guid);
    if (previous && previous.url !== b.url) throw new Error('Bookmark URL changed; result not applied');
    const key = createHash('sha256').update(b.url).digest('hex');
    const imagePath = image ? `screenshots/${key}.${payload.id.toLowerCase()}${r.status === 'success' ? '' : '.headless.diagnostic'}.png` : null;
    if (image) {
      const file = path.join(outputDir, imagePath);
      await fs.mkdir(path.dirname(file), { recursive: true });
      try { await fs.writeFile(file, image, { flag: 'wx' }); }
      catch (error) {
        if (error.code !== 'EEXIST' || !(await fs.readFile(file)).equals(image)) throw error;
      }
      await flushImage(file);
    }
    const result = {
      ...previous,
      guid: b.guid, url: b.url, title: b.title ?? previous?.title ?? b.url,
      folderPath: b.folderPath ?? previous?.folderPath ?? 'Direct URLs',
      position: b.position ?? previous?.position ?? 0, status: r.status, scannedAt: r.scannedAt,
      httpStatus: r.httpStatus ?? null, error: r.error ?? null, pageTitle: r.pageTitle ?? null,
      finalUrl: r.finalUrl ?? null, browserMode: r.browserMode ?? null,
      screenshot: r.status === 'success' ? imagePath : null,
      diagnosticScreenshot: r.status === 'success' ? null : imagePath
    };
    const updated = appendCheck(previous, preserveSuccessfulCapture(previous, result), 'api');
    updated.removalReview = reviewForResult(previous, result);
    const check = updated.checkHistory.at(-1);
    check.ingestId = payload.id;
    check.ingestFingerprint = fingerprint;
    if (previous) manifest.bookmarks[manifest.bookmarks.indexOf(previous)] = updated;
    else manifest.bookmarks.push(updated);
    if (result.status === 'challenge') deferChallenge(manifest, b.url, result);
    manifest.scannedAt = new Date().toISOString();
    await store.save(manifest);
    return { accepted: true, duplicate: false, id: payload.id };
  } finally { await store.close(); }
}
