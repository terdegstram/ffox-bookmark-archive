/* global browser, DEFAULTS, captureVisible, findBookmark, bookmarkFolderPath, uploadCapture */
const $ = id => document.getElementById(id);

async function refreshTabInfo() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  $('page').textContent = tab ? `${tab.title || ''} — ${tab.url || ''}` : '';
  $('found').textContent = '';
  if (!tab?.url || !/^https?:/i.test(tab.url)) {
    $('capture').disabled = true;
    $('found').textContent = 'Тази страница не е HTTP(S).';
    return;
  }
  $('capture').disabled = false;
  try {
    const bookmark = await findBookmark(browser, tab.url);
    $('found').textContent = bookmark
      ? `Намерен bookmark: ${bookmark.url}`
      : 'Няма точно съвпадение в Firefox bookmarks; ще опитам по нормализиран URL.';
  } catch { /* The capture attempt reports the real result. */ }
}

async function init() {
  const settings = await browser.storage.local.get(DEFAULTS);
  if (!settings.token) $('status').textContent = 'Липсва capture token. Отвори „Настройки…“ и го запиши.';
  await refreshTabInfo();
}

$('settings').addEventListener('click', () => browser.runtime.openOptionsPage());

$('capture').addEventListener('click', async () => {
  $('capture').disabled = true;
  $('status').textContent = 'Заснемане…';
  $('preview').hidden = true;
  try {
    const settings = await browser.storage.local.get(DEFAULTS);
    if (!settings.token) throw new Error('Липсва capture token. Отвори „Настройки…“ и го запиши.');
    const shot = await captureVisible(browser);
    $('preview').src = shot.dataUrl;
    $('preview').hidden = false;
    const bookmark = await findBookmark(browser, shot.url);
    const folderPath = bookmark ? await bookmarkFolderPath(browser, bookmark.parentId) : undefined;
    $('status').textContent = 'Качване…';
    const saved = await uploadCapture({
      galleryUrl: settings.galleryUrl, token: settings.token, url: bookmark?.url ?? shot.url,
      pngBase64: shot.dataUrl.split(',')[1],
      bookmark: bookmark ? { guid: bookmark.id, title: bookmark.title || '', folderPath } : undefined
    });
    $('status').textContent = `${saved.created ? 'Създаден запис и качено' : 'Качено'} към „${saved.bookmark.title}” (${new Date(saved.addedAt).toLocaleString()}).`;
  } catch (error) {
    $('status').textContent = `Грешка: ${error.message}`;
  } finally {
    $('capture').disabled = false;
  }
});

init();
