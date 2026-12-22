/* global browser, DEFAULTS, parseSettings */
const $ = id => document.getElementById(id);

async function load() {
  const saved = await browser.storage.local.get(DEFAULTS);
  $('gallery').value = saved.galleryUrl;
  $('token').value = saved.token;
  $('autoRegister').checked = saved.autoRegister !== false;
}

$('save').addEventListener('click', async () => {
  try {
    const settings = parseSettings($('gallery').value, $('token').value);
    await browser.storage.local.set({ ...settings, autoRegister: $('autoRegister').checked });
    $('token').value = settings.token;
    $('status').textContent = 'Записано.';
    $('status').style.color = '#1a6b32';
  } catch (error) {
    $('status').textContent = `Грешка: ${error.message}`;
    $('status').style.color = '#a22';
  }
});

load();
