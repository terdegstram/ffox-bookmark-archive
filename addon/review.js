/* global browser */
// Shared logic deliberately has no filesystem, network or background access.
function parseRemovalList(text) {
  const data = JSON.parse(text);
  if (data?.format !== 'firefox-bookmark-removal-list' || data.version !== 1 || !Array.isArray(data.bookmarks) || data.bookmarks.length > 10000) {
    throw new Error('Невалиден или неподдържан файл.');
  }
  const seen = new Set();
  return data.bookmarks.map(item => {
    if (!item || !/^[a-zA-Z0-9_-]{12}$/.test(item.guid) || typeof item.url !== 'string' || !/^https?:\/\//i.test(item.url) || seen.has(item.guid)) {
      throw new Error('Невалиден или повтарящ се bookmark във файла.');
    }
    seen.add(item.guid);
    return { guid: item.guid, url: item.url, title: String(item.title ?? item.url), reason: String(item.reason ?? '') };
  });
}
async function currentBookmark(api, item) {
  try {
    const nodes = await api.bookmarks.get(item.guid);
    const node = nodes[0];
    return node && node.url === item.url && !node.unmodifiable ? node : null;
  } catch { return null; }
}
async function removeSelected(api, items) {
  const results = [];
  for (const item of items) {
    const node = await currentBookmark(api, item); // Re-check immediately before mutation.
    if (!node) { results.push({ ...item, result: 'changed_or_missing' }); continue; }
    try { await api.bookmarks.remove(item.guid); results.push({ ...item, result: 'removed' }); }
    catch { results.push({ ...item, result: 'failed' }); }
  }
  return results;
}
if (typeof module !== 'undefined') module.exports = { parseRemovalList, currentBookmark, removeSelected };
