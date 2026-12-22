/* global browser, DEFAULTS, samePageUrl, bookmarkFolderPath */
// Registers a newly created bookmark in the local archive without a screenshot,
// but only when it belongs to the page open in the active tab. Capture stays a
// manual action in the popup.

async function registerBookmark({ galleryUrl, token, url, bookmark }, fetchImpl = globalThis.fetch) {
  const base = String(galleryUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/i.test(base)) throw new Error('Невалиден адрес на галерията.');
  const response = await fetchImpl(`${base}/api/register-bookmark`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Capture-Token': String(token ?? '') },
    body: JSON.stringify({ url, bookmark: { guid: bookmark.guid, title: bookmark.title, folderPath: bookmark.folderPath } })
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    throw new Error(`Галерията върна ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response.json();
}

async function onBookmarkCreated(api, node) {
  if (node?.type !== 'bookmark' || !/^https?:/i.test(node.url ?? '')) return { skipped: 'not_http_bookmark' };
  const settings = await api.storage.local.get({ ...DEFAULTS, autoRegister: true });
  if (!settings.autoRegister) return { skipped: 'disabled' };
  if (!settings.token) return { skipped: 'no_token' };
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !samePageUrl(tab.url, node.url)) return { skipped: 'not_active_page' };
  const folderPath = await bookmarkFolderPath(api, node.parentId);
  return registerBookmark({
    galleryUrl: settings.galleryUrl, token: settings.token, url: node.url,
    bookmark: { guid: node.id, title: node.title || '', folderPath }
  });
}

if (typeof browser !== 'undefined' && browser.bookmarks?.onCreated) {
  browser.bookmarks.onCreated.addListener(async (id, node) => {
    try { await onBookmarkCreated(browser, node); }
    catch { /* Registration is best-effort; the popup capture path reports errors. */ }
  });
}

if (typeof module !== 'undefined') module.exports = { registerBookmark, onBookmarkCreated };
