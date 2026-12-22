import { createHash } from 'node:crypto';

export function normalizeHttpUrl(value) {
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
    return parsed.href;
  } catch { throw new Error('URL must be a valid HTTP or HTTPS URL'); }
}

export function selectTargets(folders, folderPath, url) {
  if (!folderPath && !url) throw new Error('scan requires --folder PATH or --url URL');
  let normalizedUrl;
  if (url) normalizedUrl = normalizeHttpUrl(url);
  let scope = folders;
  let selectedFolder = null;
  if (folderPath) {
    const normalized = folderPath.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    const matches = folders.filter(folder => folder.path.toLowerCase() === normalized || folder.name.toLowerCase() === normalized);
    if (matches.length !== 1) throw new Error(matches.length ? 'Folder name is ambiguous; use its full path.' : 'Folder not found.');
    selectedFolder = matches[0].path;
    scope = folders.filter(folder => folder.path === selectedFolder || folder.path.startsWith(`${selectedFolder}/`));
  }
  let targets = scope.flatMap(folder => folder.bookmarks.map(bookmark => ({ ...bookmark, folderPath: folder.path })));
  if (url) {
    targets = targets.filter(bookmark => {
      try { return new URL(bookmark.url).href === normalizedUrl; } catch { return false; }
    });
    if (!targets.length) {
      if (folderPath) throw new Error('The requested URL was not found in the selected bookmark folder.');
      targets = [{ guid: `url-${createHash('sha256').update(normalizedUrl).digest('hex')}`, url: normalizedUrl,
        title: normalizedUrl, folderPath: 'Direct URLs', position: 0 }];
    }
  }
  return { selectedFolder, targets };
}
