import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launchBrowser } from '../src/browser.js';
import { createConsentHandler } from '../src/consent.js';
import { waitForVisualReady } from '../src/readiness.js';

test('observation window catches a cookie banner arriving after initial content stability', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main><h1>Loaded product</h1></main><script>
      setTimeout(()=>{const banner=document.createElement('div');banner.id='cookie-banner';
      banner.innerHTML='<p>Използваме бисквитки</p><button>Приемам всички</button>';
      banner.querySelector('button').onclick=()=>{window.accepted=true;banner.remove();};document.body.append(banner);},3000);
      </script>`);
    const consent = createConsentHandler(page);
    const result = await waitForVisualReady(page, 10000, () => consent.poll(), { minWaitMs: 5000 });
    assert.equal(result.ready, true);
    assert.ok(result.waitedMs >= 5000);
    assert.equal(consent.report.status, 'dismissed');
    assert.equal(await page.evaluate(() => window.accepted), true);
  } finally { await browser.close(); }
});

test('custom cookie-heading dialog accepts agreement but not disagreement', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main><h1>Product</h1></main><div class="overlay"><section class="panel">
      <h2>МОЛЯ, ПОТВЪРДЕТЕ НАСТРОЙКИТЕ ЗА БИСКВИТКИ</h2><p>С вашето съгласие използваме бисквитки.</p>
      <footer><button onclick="window.wrong=true">НЕ СЪМ СЪГЛАСЕН</button>
      <button onclick="window.accepted=true;this.closest('.overlay').remove()">СЪГЛАСЕН СЪМ</button></footer>
      </section></div>`);
    const handler = createConsentHandler(page);
    await handler.poll();
    await handler.poll();
    assert.equal(handler.report.provider, 'cookie-heading');
    assert.equal(handler.report.status, 'dismissed');
    assert.equal(await page.evaluate(() => window.accepted), true);
    assert.equal(await page.evaluate(() => window.wrong), undefined);
    await page.setContent('<div><h2>Условия за покупка</h2><p>Бисквитки се споменават другаде в страницата.</p><button>Съгласен съм</button></div>');
    const unrelated = createConsentHandler(page);
    await unrelated.poll();
    assert.equal(unrelated.report.attempts, 0);
  } finally { await browser.close(); }
});

test('CDRmarket commonPrivacy accepts Да, съгласен съм and ignores the remaining GDPR tab', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main><h1>Honeywell CW45</h1></main>
      <div class="commonPrivacy commonPrivacy--default commonPrivacy--bottom">
        <aside class="commonPrivacy__bar"><h2>Бисквитки и GDPR</h2>
          <p>Този уебсайт използва „бисквитки“.</p>
          <div class="commonPrivacy__buttons">
            <button class="commonPrivacy__button" onclick="window.rejected=true">Отхвърляне на всички</button>
            <button class="commonPrivacy__button commonPrivacy__button--allowAll" onclick="window.accepted=true;this.closest('aside').style.display='none'">Да, съгласен съм</button>
            <a href="#">Подробни настройки с обяснение тук</a>
          </div>
        </aside><button>ОРЗД</button>
      </div>`);
    const consent = createConsentHandler(page);
    await consent.poll();
    assert.equal((await consent.poll()).blockReason, null);
    assert.equal(consent.report.provider, 'commonprivacy');
    assert.equal(consent.report.status, 'dismissed');
    assert.equal(await page.evaluate(() => window.accepted), true);
    assert.equal(await page.evaluate(() => window.rejected), undefined);
    assert.equal(await page.getByRole('button', { name: 'ОРЗД' }).isVisible(), true);
  } finally { await browser.close(); }
});

test('accepts Приемете всички only inside a visible cookie banner', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    for (const label of ['Приемете всички', 'Приемете всички бисквитки']) {
      await page.setContent(`<div role="dialog"><p>Заявки за приятелство</p><button onclick="window.wrong=true">${label}</button></div>
        <div role="dialog"><p>Този сайт използва бисквитки.</p><button onclick="this.parentElement.remove()">${label}</button></div>`);
      const consent = createConsentHandler(page);
      await consent.poll();
      await consent.poll();
      assert.equal(consent.report.status, 'dismissed');
      assert.equal(await page.evaluate(() => window.wrong), undefined);
    }
  } finally { await browser.close(); }
});

test('Cookiebot allow-all supports localized anchors and ignores allow-selection', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    for (const id of ['CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', 'CybotCookiebotDialogBodyButtonAccept']) {
      await page.setContent(`<div id="CybotCookiebotDialog">
        <p>Настройки за поверителност</p>
        <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowSelection" onclick="window.wrong=true">Приемам избраните</button>
        <a href="#" id="${id}" onclick="event.preventDefault();this.parentElement.remove()">Разрешаване на всички</a>
        </div>`);
      const consent = createConsentHandler(page);
      await consent.poll();
      await consent.poll();
      assert.equal(consent.report.provider, 'cookiebot');
      assert.equal(consent.report.status, 'dismissed');
      assert.equal(consent.report.attempts, 1);
      assert.equal(await page.evaluate(() => window.wrong), undefined);
    }
    await page.setContent('<div id="CybotCookiebotDialog" style="display:none"><button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll">Allow all</button></div>');
    const hidden = createConsentHandler(page);
    await hidden.poll();
    assert.equal(hidden.report.attempts, 0);
  } finally { await browser.close(); }
});

test('accepts a delayed Bulgarian cookie banner and waits for it to disappear', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<main><h1>Product</h1></main><script>
      setTimeout(()=>{const d=document.createElement('div');d.setAttribute('role','dialog');
      d.innerHTML='<p>Използваме бисквитки</p><button>Приемам всички</button>';
      d.querySelector('button').onclick=()=>{window.accepted=true;d.remove();};document.body.append(d);},400);
      </script>`);
    const consent = createConsentHandler(page);
    const ready = await waitForVisualReady(page, 10000, () => consent.poll());
    assert.equal(ready.ready, true);
    assert.equal(await page.evaluate(() => window.accepted), true);
    assert.equal(consent.report.status, 'dismissed');
    assert.equal(consent.report.attempts, 1);
  } finally { await browser.close(); }
});

test('ignores unrelated Accept all and hidden banners; supports iframe and limits clicks', async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div role="dialog"><p>Purchase agreement</p><button onclick="window.wrong=true">Accept all</button></div>
      <div id="cookie-banner" style="display:none">Cookies<button>Accept all</button></div>`);
    const unrelated = createConsentHandler(page);
    await unrelated.poll();
    assert.equal(unrelated.report.attempts, 0);
    assert.equal(await page.evaluate(() => window.wrong), undefined);

    await page.setContent('<iframe></iframe>');
    const frame = page.frames().find((f) => f !== page.mainFrame());
    await frame.setContent('<div id="cookie-consent"><p>We use cookies</p><button onclick="window.clicks=(window.clicks||0)+1">Accept all cookies</button></div>');
    const stuck = createConsentHandler(page);
    await stuck.poll();
    assert.equal((await stuck.poll()).blockReason, 'cookie_banner');
    assert.equal(await frame.evaluate(() => window.clicks), 1);
    assert.equal(stuck.report.status, 'clicked');
  } finally { await browser.close(); }
});
