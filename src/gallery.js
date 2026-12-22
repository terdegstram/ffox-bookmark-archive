import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { screenshotPathPattern } from './image-path.js';

export const galleryItemId = (item) => createHash('sha256').update(`${item.guid ?? ''}\n${item.url ?? ''}`).digest('hex');

export async function readGalleryItems(outputDir = 'output') {
  const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
  if (!Array.isArray(manifest.bookmarks)) throw new Error('Invalid manifest: bookmarks must be an array');
  const items = await Promise.all(manifest.bookmarks.map(async (item) => {
    const candidates = [];
    if (Array.isArray(item.checkHistory)) {
      for (let i = item.checkHistory.length - 1; i >= 0; i--) {
        const check = item.checkHistory[i];
        if (check?.source === 'manual' && check.url === item.url) {
          candidates.push({ file: check.screenshot, date: check.checkedAt, manual: true });
        }
      }
    }
    candidates.push(
      { file: item.screenshot, date: item.scannedAt },
      { file: item.lastSuccessful?.screenshot, date: item.lastSuccessful?.scannedAt },
      { file: item.diagnosticScreenshot, date: item.scannedAt, diagnostic: true }
    );
    let image;
    for (const candidate of candidates) {
      if (typeof candidate.file === 'string' && screenshotPathPattern.test(candidate.file)
          && await fs.stat(path.join(outputDir, candidate.file)).then(stat => stat.isFile(), () => false)) {
        image = candidate;
        break;
      }
    }
    let host = '';
    let url = '';
    try {
      const parsed = new URL(item.url);
      if (['https:', 'http:'].includes(parsed.protocol)) { host = parsed.hostname.replace(/^www\./, ''); url = parsed.href; }
    } catch { /* Invalid source URLs are displayed as text, never linked. */ }
    return {
      id: galleryItemId(item),
      title: String(item.title ?? item.url ?? 'Без заглавие'), url, host,
      folder: String(item.folderPath ?? 'Без папка'), position: Number(item.position) || 0,
      status: String(item.status ?? 'unknown'), date: image?.date ?? item.scannedAt ?? null,
      checkedAt: item.scannedAt ?? null,
      deletionState: item.bookmarkDeletion?.state ?? null,
      image: image?.file ?? null, diagnostic: Boolean(image?.diagnostic), manual: Boolean(image?.manual),
      error: item.error ? String(item.error) : null
    };
  }));
  return items;
}

export async function renderGallery(outputDir = 'output') {
  const items = await readGalleryItems(outputDir);
  const template = await fs.readFile(new URL('./gallery.html', import.meta.url), 'utf8');
  const json = JSON.stringify(items).replaceAll('<', '\\u003c');
  return template.replace('/*__BOOKMARK_DATA__*/[]', () => json);
}

export async function buildGallery(outputDir = 'output') {
  const destination = path.resolve(outputDir, 'gallery.html');
  await fs.writeFile(destination, await renderGallery(outputDir), 'utf8');
  console.log(`Gallery: ${destination}`);
  return destination;
}
