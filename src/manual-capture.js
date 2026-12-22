import fs from 'node:fs/promises';
import path from 'node:path';
import { galleryItemId } from './gallery.js';
import { saveManualImage } from './gallery-history.js';
import { openManifestStore } from './storage.js';

// Cloudflare adds transient challenge parameters such as __cf_chl_rt_tk to the
// visible URL; they must not prevent matching the bookmark the user saved.
const challengeParam = /^__cf_chl/i;
const firefoxGuid = /^[A-Za-z0-9_-]{12}$/;

export function normalizeCaptureUrl(value) {
  const parsed = new URL(value);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('URL must be a valid HTTP or HTTPS URL');
  for (const key of [...parsed.searchParams.keys()]) {
    if (challengeParam.test(key)) parsed.searchParams.delete(key);
  }
  parsed.hash = '';
  return parsed.href;
}

export function findBookmarkByUrl(manifest, url) {
  const items = Array.isArray(manifest?.bookmarks) ? manifest.bookmarks : [];
  const exact = items.filter(item => typeof item.url === 'string' && item.url === url);
  if (exact.length === 1) return exact[0];
  const target = normalizeCaptureUrl(url);
  const matches = items.filter(item => {
    try { return typeof item.url === 'string' && normalizeCaptureUrl(item.url) === target; }
    catch { return false; }
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw Object.assign(new Error('Повече от един bookmark съвпада с този URL.'), { code: 'AMBIGUOUS' });
  throw Object.assign(new Error('URL не е намерен в bookmarks.'), { code: 'ENOENT' });
}

function metadata(meta, url) {
  return {
    guid: typeof meta.guid === 'string' && firefoxGuid.test(meta.guid) ? meta.guid : null,
    title: typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim().slice(0, 4096) : null,
    folderPath: typeof meta.folderPath === 'string' && meta.folderPath.trim() ? meta.folderPath.trim().slice(0, 4096) : null
  };
}

export async function saveCapturedImage(outputDir, url, bytes, meta = {}) {
  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
  let bookmark;
  let created = false;
  try {
    bookmark = findBookmarkByUrl(manifest, url);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const details = metadata(meta, url);
    if (!details.guid) throw error;
    // A bookmark added after the last scan is not in the archive yet. The
    // Firefox GUID is reused so a later scan updates this same record.
    bookmark = manifest.bookmarks.find(item => item.guid === details.guid);
    if (!bookmark) {
      bookmark = {
        guid: details.guid,
        url: normalizeCaptureUrl(url),
        title: details.title ?? normalizeCaptureUrl(url),
        folderPath: details.folderPath ?? 'Direct URLs',
        position: 0, status: 'unknown', scannedAt: new Date().toISOString()
      };
      created = true;
    }
  }
  const id = galleryItemId(bookmark);
  const saved = await saveManualImage(outputDir, id, bytes, created ? bookmark : undefined);
  return { ...saved, created, bookmark: { id, title: String(bookmark.title ?? bookmark.url ?? ''), url: bookmark.url } };
}

export async function registerBookmark(outputDir, url, meta = {}) {
  const details = metadata(meta, url);
  const normalized = normalizeCaptureUrl(url);
  const store = await openManifestStore(outputDir);
  try {
    let bookmark = null;
    try { bookmark = findBookmarkByUrl(store.manifest, normalized); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!bookmark && details.guid) bookmark = store.manifest.bookmarks.find(item => item.guid === details.guid);
    if (bookmark) {
      // Fill only missing metadata; never overwrite a scan result or its status.
      let changed = false;
      if (!bookmark.title && details.title) { bookmark.title = details.title; changed = true; }
      if (!bookmark.folderPath && details.folderPath) { bookmark.folderPath = details.folderPath; changed = true; }
      if (changed) await store.save(store.manifest);
      return { created: false, bookmark: { id: galleryItemId(bookmark), title: String(bookmark.title ?? bookmark.url ?? ''), url: bookmark.url } };
    }
    if (!details.guid) throw Object.assign(new Error('URL не е намерен и няма GUID за създаване.'), { code: 'ENOENT' });
    const now = new Date().toISOString();
    bookmark = {
      guid: details.guid, url: normalized,
      title: details.title ?? normalized,
      folderPath: details.folderPath ?? 'Direct URLs',
      position: 0, status: 'unknown', scannedAt: now
    };
    store.manifest.bookmarks.push(bookmark);
    store.manifest.scannedAt = now;
    await store.save(store.manifest);
    return { created: true, bookmark: { id: galleryItemId(bookmark), title: bookmark.title, url: bookmark.url } };
  } finally { await store.close(); }
}
