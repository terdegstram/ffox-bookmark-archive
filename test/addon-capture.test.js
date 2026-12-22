import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

async function run(source, sandbox) {
  vm.runInNewContext(source, sandbox);
  return sandbox;
}

async function loadCommon() {
  const source = await fs.readFile(new URL('../addon-capture/common.js', import.meta.url), 'utf8');
  return (await run(source, { module: { exports: {} }, URL })).module.exports;
}

async function load() {
  const common = await fs.readFile(new URL('../addon-capture/common.js', import.meta.url), 'utf8');
  const capture = await fs.readFile(new URL('../addon-capture/capture.js', import.meta.url), 'utf8');
  const sandbox = { module: { exports: {} }, URL };
  await run(common, sandbox);
  return (await run(capture, sandbox)).module.exports;
}

async function loadBackground(fetchImpl) {
  const common = await fs.readFile(new URL('../addon-capture/common.js', import.meta.url), 'utf8');
  const settings = await fs.readFile(new URL('../addon-capture/settings.js', import.meta.url), 'utf8');
  const background = await fs.readFile(new URL('../addon-capture/background.js', import.meta.url), 'utf8');
  const sandbox = { module: { exports: {} }, URL, console, fetch: fetchImpl };
  await run(common, sandbox);
  await run(settings, sandbox);
  return (await run(background, sandbox)).module.exports;
}

async function loadSettings() {
  const source = await fs.readFile(new URL('../addon-capture/settings.js', import.meta.url), 'utf8');
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(source, sandbox);
  return sandbox.module.exports;
}

test('manifest declares capture host access without a runtime permission prompt', async () => {
  const manifest = JSON.parse(await fs.readFile(new URL('../addon-capture/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ['bookmarks', 'storage', 'tabs']);
  assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(manifest.options_ui.page, 'options.html');
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
  const source = await fs.readFile(new URL('../addon-capture/capture.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('permissions.request'), 'runtime permission requests break the popup user-input chain');
  assert.ok(!source.includes('api.fetch'), 'Firefox WebExtensions have no browser.fetch; use the global fetch');
  const popup = await fs.readFile(new URL('../addon-capture/popup.html', import.meta.url), 'utf8');
  assert.ok(!popup.includes('id="token"'), 'the token belongs in the options page, not the popup');
});

test('settings validate the gallery address and token length', async () => {
  const { parseSettings, DEFAULTS } = await loadSettings();
  assert.equal(DEFAULTS.autoRegister, true);
  const ok = parseSettings(' http://127.0.0.1:8765/ ', 't'.repeat(32));
  assert.equal(ok.galleryUrl, 'http://127.0.0.1:8765');
  assert.equal(ok.token, 't'.repeat(32));
  assert.throws(() => parseSettings('127.0.0.1:8765', 't'.repeat(32)), /http/);
  assert.throws(() => parseSettings('http://127.0.0.1:8765/path', 't'.repeat(32)), /http/);
  assert.throws(() => parseSettings('http://127.0.0.1:8765', 'short'), /32/);
});

test('bookmark lookup strips Cloudflare challenge parameters and returns the node', async () => {
  const { findBookmark, findBookmarkUrl } = await load();
  const searches = [];
  const node = { id: 'AbCdEf123456', type: 'bookmark', url: 'https://example.test/page', title: 'Page', parentId: 'folder1' };
  const api = { bookmarks: { search: async ({ url }) => {
    searches.push(url);
    return url === node.url ? [node] : [];
  } } };
  const found = await findBookmark(api, 'https://example.test/page?__cf_chl_rt_tk=abc#top');
  assert.equal(found.id, node.id);
  assert.equal(found.parentId, 'folder1');
  assert.equal(searches[0], 'https://example.test/page');
  assert.equal(await findBookmarkUrl(api, 'https://example.test/other'), null);
});

test('folder path walks up to the root folder like the scanner', async () => {
  const { bookmarkFolderPath, samePageUrl } = await loadCommon();
  const nodes = {
    folder1: { id: 'folder1', type: 'folder', title: 'EMAG', parentId: 'menu________' },
    menu________: { id: 'menu________', type: 'folder', title: 'Bookmarks Menu', parentId: 'root________' },
    root________: { id: 'root________', type: 'folder', title: '', parentId: undefined }
  };
  const api = { bookmarks: { get: async id => nodes[id] ? [nodes[id]] : [] } };
  assert.equal(await bookmarkFolderPath(api, 'folder1'), 'Bookmarks Menu/EMAG');
  assert.equal(await bookmarkFolderPath(api, undefined), 'Direct URLs');
  assert.equal(samePageUrl('https://example.test/page?__cf_chl_rt_tk=x', 'https://example.test/page'), true);
  assert.equal(samePageUrl('https://example.test/page', 'https://example.test/other'), false);
});

test('capture reads the active tab and refuses non-HTTP pages', async () => {
  const { captureVisible } = await load();
  const captures = [];
  const api = { tabs: {
    query: async () => [{ windowId: 7, title: 'Cults3D', url: 'https://cults3d.com/en/3d-model/x' }],
    captureVisibleTab: async (windowId, options) => { captures.push({ windowId, options }); return 'data:image/png;base64,AAAA'; }
  } };
  const shot = await captureVisible(api);
  assert.equal(shot.dataUrl, 'data:image/png;base64,AAAA');
  assert.equal(shot.url, 'https://cults3d.com/en/3d-model/x');
  assert.equal(JSON.stringify(captures), JSON.stringify([{ windowId: 7, options: { format: 'png' } }]));

  const blank = { tabs: { ...api.tabs, query: async () => [{ windowId: 1, title: 't', url: 'about:blank' }] } };
  await assert.rejects(() => captureVisible(blank), /HTTP/);
});

test('upload posts the PNG, token and bookmark identity; surfaces gallery errors', async () => {
  const { uploadCapture } = await load();
  const calls = [];
  const okFetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 201, json: async () => ({ addedAt: '2026-12-22T00:00:00Z', created: true, bookmark: { title: 'Page' } }) };
  };
  const saved = await uploadCapture({
    galleryUrl: 'http://127.0.0.1:8765/', token: 't'.repeat(32), url: 'https://example.test/', pngBase64: 'AAAA',
    bookmark: { guid: 'AbCdEf123456', title: 'Page', folderPath: 'Bookmarks Menu/EMAG' }
  }, okFetch);
  assert.equal(saved.bookmark.title, 'Page');
  assert.equal(saved.created, true);
  assert.equal(calls[0].url, 'http://127.0.0.1:8765/api/manual-capture');
  assert.equal(calls[0].options.headers['X-Capture-Token'], 't'.repeat(32));
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.url, 'https://example.test/');
  assert.equal(JSON.stringify(body.bookmark), JSON.stringify({ guid: 'AbCdEf123456', title: 'Page', folderPath: 'Bookmarks Menu/EMAG' }));

  const errorFetch = async () => ({ ok: false, status: 404, text: async () => 'URL не е намерен в bookmarks.' });
  await assert.rejects(() => uploadCapture({
    galleryUrl: 'http://127.0.0.1:8765', token: 't', url: 'https://example.test/', pngBase64: 'AAAA'
  }, errorFetch), /404.*не е намерен/);
  await assert.rejects(() => uploadCapture({ galleryUrl: 'nope', token: 't', url: 'u', pngBase64: 'A' }, okFetch), /Невалиден адрес/);
});

test('new bookmark registration creates a record only for the active page and stays opt-in', async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 201, json: async () => ({ created: true, bookmark: { title: 'Page' } }) };
  };
  const { onBookmarkCreated } = await loadBackground(fakeFetch);
  const nodes = {
    folder1: { id: 'folder1', type: 'folder', title: 'EMAG', parentId: 'menu________' },
    menu________: { id: 'menu________', type: 'folder', title: 'Bookmarks Menu', parentId: 'root________' }
  };
  const makeApi = (overrides = {}) => ({
    storage: { local: { get: async defaults => ({ ...defaults, galleryUrl: 'http://127.0.0.1:8765', token: 't'.repeat(32), ...overrides.settings }) } },
    tabs: { query: async () => [{ url: overrides.tabUrl ?? 'https://example.test/page?__cf_chl_rt_tk=x' }] },
    bookmarks: { get: async id => nodes[id] ? [nodes[id]] : [] }
  });
  const node = { id: 'AbCdEf123456', type: 'bookmark', url: 'https://example.test/page', title: 'Page', parentId: 'folder1' };

  const created = await onBookmarkCreated(makeApi(), node);
  assert.equal(created.created, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:8765/api/register-bookmark');
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.url, node.url);
  assert.equal(JSON.stringify(body.bookmark), JSON.stringify({ guid: node.id, title: 'Page', folderPath: 'Bookmarks Menu/EMAG' }));
  assert.equal(calls[0].options.headers['X-Capture-Token'], 't'.repeat(32));

  assert.equal((await onBookmarkCreated(makeApi({ settings: { autoRegister: false } }), node)).skipped, 'disabled');
  assert.equal((await onBookmarkCreated(makeApi({ tabUrl: 'https://example.test/other' }), node)).skipped, 'not_active_page');
  assert.equal((await onBookmarkCreated(makeApi({ settings: { token: '' } }), node)).skipped, 'no_token');
  assert.equal((await onBookmarkCreated(makeApi(), { ...node, type: 'folder' })).skipped, 'not_http_bookmark');
  assert.equal(calls.length, 1);
});
