import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { galleryItemId } from './gallery.js';
import { historyForDisplay, appendCheck } from './history.js';
import { openManifestStore, flushImage } from './storage.js';
import { screenshotPathPattern } from './image-path.js';

async function readManifest(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}
function findBookmark(manifest, id) {
  const item = manifest.bookmarks.find(b => galleryItemId(b) === id);
  if (!item) throw Object.assign(new Error('Bookmark not found'), { code: 'ENOENT' });
  return item;
}

export const MANUAL_IMAGE_LIMIT = 16 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function isBoundedPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(pngSignature)
      || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 24_000_000) return false;
  let hasImageData = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    offset += length + 12;
    if (offset > bytes.length || type === 'IHDR') return false;
    if (type === 'IDAT' && length) hasImageData = true;
    if (type === 'IEND') return hasImageData && length === 0 && offset === bytes.length;
  }
  return false;
}

export async function saveManualImage(outputDir, id, bytes, create) {
  if (bytes.length > MANUAL_IMAGE_LIMIT || !isBoundedPng(bytes)) {
    throw Object.assign(new Error('Невалидно или прекалено голямо PNG изображение.'), { code: 'INVALID_IMAGE' });
  }
  const store = await openManifestStore(outputDir);
  try {
    let bookmark = store.manifest.bookmarks.find(b => galleryItemId(b) === id);
    if (!bookmark && create) {
      bookmark = create;
      store.manifest.bookmarks.push(bookmark);
      store.manifest.scannedAt = new Date().toISOString();
    }
    if (!bookmark) throw Object.assign(new Error('Bookmark not found'), { code: 'ENOENT' });
    const key = createHash('sha256').update(bookmark.url).digest('hex');
    const screenshot = `screenshots/${key}.${randomUUID()}.png`;
    const destination = path.join(outputDir, screenshot);
    const addedAt = new Date().toISOString();
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, bytes, { flag: 'wx' });
    await flushImage(destination);
    bookmark.checkHistory = appendCheck(bookmark, {
      url: bookmark.url, status: 'manual_capture', scannedAt: addedAt, screenshot
    }, 'manual').checkHistory;
    await store.save(store.manifest);
    return { image: `/${screenshot}`, addedAt };
  } finally { await store.close(); }
}
function publicChecks(bookmark, base, category) {
  return historyForDisplay(bookmark).map(check => ({
    id: check.id, category, source: check.source, checkedAt: check.checkedAt,
    status: check.status, httpStatus: check.httpStatus ?? null,
    error: check.error ?? null,
    image: screenshotPathPattern.test(check.screenshot ?? '') ? `${base}${check.screenshot}` : null,
    diagnosticImage: screenshotPathPattern.test(check.diagnosticScreenshot ?? '') ? `${base}${check.diagnosticScreenshot}` : null
  }));
}
export async function readBookmarkHistory(outputDir, id) {
  const main = await readManifest(path.join(outputDir, 'manifest.json'));
  const bookmark = findBookmark(main, id);
  const checks = publicChecks(bookmark, '/', 'archive');
  try {
    const comparison = await readManifest(path.join(outputDir, 'checks', id, 'manifest.json'));
    const item = comparison.bookmarks.find(b => b.guid === bookmark.guid && b.url === bookmark.url);
    if (item) checks.push(...publicChecks(item, `/checks/${id}/`, 'comparison'));
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return checks.sort((a, b) => (b.checkedAt ?? '').localeCompare(a.checkedAt ?? ''));
}

export async function promoteComparison(outputDir, id, checkId) {
  const mainStore = await openManifestStore(outputDir);
  let checkStore;
  try {
    const bookmark = findBookmark(mainStore.manifest, id);
    checkStore = await openManifestStore(path.join(outputDir, 'checks', id));
    const current = checkStore.manifest.bookmarks.find(b => b.guid === bookmark.guid && b.url === bookmark.url);
    const check = current?.checkHistory?.find(c => c.id === checkId);
    if (!check || check.status !== 'success' || !screenshotPathPattern.test(check.screenshot ?? '')) {
      throw new Error('Only an existing successful comparison image can be saved');
    }
    if (bookmark.checkHistory?.some(c => c.promotedFrom === checkId)) return;
    const bytes = await fs.readFile(path.join(outputDir, 'checks', id, check.screenshot));
    const filename = `${createHash('sha256').update(bookmark.url).digest('hex')}.${randomUUID()}.png`;
    const relative = `screenshots/${filename}`;
    const destination = path.join(outputDir, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, bytes, { flag: 'wx' });
    await flushImage(destination);
    // Preserve the current status/cover: promotion adds an archival version.
    const updated = appendCheck(bookmark, {
      ...bookmark, status: 'success', screenshot: relative, diagnosticScreenshot: null,
      scannedAt: check.checkedAt, httpStatus: check.httpStatus,
      pageTitle: check.pageTitle, finalUrl: check.finalUrl, error: null, attemptHistory: []
    }, 'promoted_comparison');
    const history = updated.checkHistory;
    history[history.length - 1].promotedFrom = checkId;
    bookmark.checkHistory = history;
    await mainStore.save(mainStore.manifest);
  } finally {
    await checkStore?.close();
    await mainStore.close();
  }
}
