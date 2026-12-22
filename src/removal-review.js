import fs from 'node:fs/promises';
import path from 'node:path';
import { galleryItemId } from './gallery.js';
import { deletionReason } from './removed-page.js';
import { openManifestStore } from './storage.js';

export function reviewForResult(previous, result) {
  // A verification challenge is not evidence that the page is gone.
  const reason = result.status === 'challenge' ? null : deletionReason(result);
  if (reason && !/^url-[a-f0-9]{64}$/.test(result.guid)) {
    return { state: 'pending', reason, checkedAt: result.scannedAt, url: result.url,
      httpStatus: result.httpStatus ?? null };
  }
  // A new result invalidates an earlier decision; never silently keep an old
  // approval after the page changes, becomes inaccessible, or is interrupted.
  if (previous?.removalReview) return { ...previous.removalReview, state: 'stale',
    staleAt: result.scannedAt, staleReason: 'new_check' };
  return undefined;
}

export async function readRemovalReviews(outputDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
  return manifest.bookmarks.filter(item => item.removalReview).map(item => ({
    id: galleryItemId(item), title: item.title, url: item.url, folder: item.folderPath,
    ...item.removalReview
  }));
}

export async function exportApproved(outputDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
  return {
    format: 'firefox-bookmark-removal-list', version: 1, exportedAt: new Date().toISOString(),
    bookmarks: manifest.bookmarks.filter(item => item.removalReview?.state === 'approved'
      && item.removalReview.url === item.url
      && /^[a-zA-Z0-9_-]{12}$/.test(item.guid)
      && /^https?:\/\//i.test(item.url))
      .map(item => ({ guid: item.guid, url: item.url, title: item.title ?? item.url,
        reason: item.removalReview.reason, checkedAt: item.removalReview.checkedAt }))
  };
}

export async function decideRemoval(outputDir, id, decision, expectedCheckedAt) {
  if (!['approved', 'rejected'].includes(decision)) throw new Error('Invalid decision');
  const store = await openManifestStore(outputDir);
  try {
    const item = store.manifest.bookmarks.find(bookmark => galleryItemId(bookmark) === id);
    const review = item?.removalReview;
    if (!review || review.state !== 'pending' || review.checkedAt !== expectedCheckedAt || review.url !== item.url) {
      throw new Error('Candidate changed; refresh the list before deciding');
    }
    item.removalReview = { ...review, state: decision, decidedAt: new Date().toISOString() };
    await store.save(store.manifest);
    return item.removalReview;
  } finally { await store.close(); }
}
