/* global browser */
// No filesystem or bookmark mutation. The popup captures the active tab, finds
// the matching Firefox bookmark URL and posts one PNG to the local gallery.
// <all_urls> is declared in the manifest because tabs.captureVisibleTab requires
// it in Firefox; there is no runtime permission prompt.

async function captureVisible(api) {
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab) throw new Error('Няма активен раздел.');
  if (!tab.url || !/^https?:/i.test(tab.url)) throw new Error('Може да се заснема само HTTP(S) страница.');
  const dataUrl = await api.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  return { dataUrl, title: tab.title || '', url: tab.url };
}

async function findBookmark(api, tabUrl) {
  const variants = [...new Set([normalizeCandidate(tabUrl), tabUrl])].filter(Boolean);
  for (const candidate of variants) {
    try {
      const found = await api.bookmarks.search({ url: candidate });
      const bookmark = found.find(node => node.type === 'bookmark' && typeof node.url === 'string');
      if (bookmark) return bookmark;
    } catch { /* Firefox rejects malformed search URLs; try the next variant. */ }
  }
  return null;
}

async function findBookmarkUrl(api, tabUrl) {
  return (await findBookmark(api, tabUrl))?.url ?? null;
}

async function uploadCapture({ galleryUrl, token, url, pngBase64, bookmark }, fetchImpl = globalThis.fetch) {
  const base = String(galleryUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/i.test(base)) throw new Error('Невалиден адрес на галерията.');
  const payload = { url, pngBase64 };
  if (bookmark?.guid) payload.bookmark = { guid: bookmark.guid, title: bookmark.title, folderPath: bookmark.folderPath };
  const response = await fetchImpl(`${base}/api/manual-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Capture-Token': String(token ?? '') },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    throw new Error(`Галерията върна ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response.json();
}

if (typeof module !== 'undefined') module.exports = {
  captureVisible, findBookmark, findBookmarkUrl, uploadCapture
};
