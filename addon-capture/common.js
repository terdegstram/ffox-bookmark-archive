/* global browser */
// Shared helpers for the popup and the background listener. Loaded as a plain
// classic script before capture.js/background.js, so the functions are globals.

const rootFolderIds = new Set(['root________', 'menu________', 'toolbar_____', 'unfiled_____', 'mobile______']);
const challengeParam = /^__cf_chl/i;

function normalizeCandidate(value) {
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    for (const key of [...parsed.searchParams.keys()]) {
      if (challengeParam.test(key)) parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    return parsed.href;
  } catch { return null; }
}

function samePageUrl(first, second) {
  const a = normalizeCandidate(first);
  const b = normalizeCandidate(second);
  return Boolean(a && b && a === b);
}

async function bookmarkFolderPath(api, parentId) {
  const parts = [];
  let id = parentId;
  for (let depth = 0; id && depth < 32; depth++) {
    const nodes = await api.bookmarks.get(id).catch(() => []);
    const node = nodes[0];
    if (!node) break;
    if (node.type === 'folder' && node.title) parts.unshift(node.title);
    if (rootFolderIds.has(node.id) || !node.parentId) break;
    id = node.parentId;
  }
  return parts.join('/') || 'Direct URLs';
}

if (typeof module !== 'undefined') module.exports = { normalizeCandidate, samePageUrl, bookmarkFolderPath };
