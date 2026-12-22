const COOKIE_TEXT = /cookies?|бисквитк|кукита/i;
const ACCEPT = /^(accept( all)?( cookies)?|allow all( cookies)?|i agree|agree( and continue)?|приемам( всички)?( бисквитки)?|приеми( всички)?( бисквитки)?|приемете( всички)?( бисквитки)?|(да,?\s+)?съгласен съм|разреши всички|alle akzeptieren|alle cookies akzeptieren|tout accepter)[.!\s]*$/i;
const CONTAINERS = '[role="dialog"], [role="alertdialog"], #onetrust-banner-sdk, #CybotCookiebotDialog, #didomi-host, .qc-cmp2-container, .commonPrivacy__bar, [id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i]';

async function findBanner(page) {
  for (const frame of page.frames()) {
    // Cookiebot uses both anchors and buttons, with localized/custom labels.
    // Prefer its explicit allow-all control over generic text matching. Do not
    // click the separate AllowSelection/preferences controls.
    const cookiebot = frame.locator('#CybotCookiebotDialog');
    if (await cookiebot.isVisible().catch(() => false)) {
      const controls = await cookiebot.locator('#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, #CybotCookiebotDialogBodyButtonAccept').all().catch(() => []);
      for (const button of controls) {
        if (await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) {
          return { banner: cookiebot, button, provider: 'cookiebot' };
        }
      }
    }
    const banners = await frame.locator(CONTAINERS).all().catch(() => []);
    for (const banner of banners) {
      if (!await banner.isVisible().catch(() => false)) continue;
      // The explanation must mention cookies, not just the button label.
      const text = await banner.evaluate(element => {
        const copy = element.cloneNode(true);
        copy.querySelectorAll('button, a, input, select, [role="button"], script, style').forEach(node => node.remove());
        return copy.textContent ?? '';
      }).catch(() => '');
      if (!COOKIE_TEXT.test(text)) continue;
      const buttons = await banner.getByRole('button', { name: ACCEPT }).all().catch(() => []);
      for (const button of buttons) {
        if (await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) {
          const provider = await banner.evaluate(element => element.classList.contains('commonPrivacy__bar') ? 'commonprivacy' : 'generic');
          return { banner, button, provider };
        }
      }
    }
    // Some custom dialogs have no cookie-related class or ARIA dialog role.
    // Start with an exact positive control and require a nearby cookie heading,
    // never infer consent from arbitrary page text or a negative button label.
    const controls = await frame.getByRole('button', { name: ACCEPT })
      .or(frame.getByRole('link', { name: ACCEPT })).all().catch(() => []);
    for (const button of controls) {
      if (!await button.isVisible().catch(() => false) || !await button.isEnabled().catch(() => false)) continue;
      let parent = button;
      for (let depth = 0; depth < 6; depth++) {
        parent = parent.locator('..');
        const info = await parent.evaluate(element => {
          const stop = ['BODY', 'HTML', 'MAIN'].includes(element.tagName);
          const heading = [...element.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].map(h => h.textContent).join(' ');
          return { stop, heading, length: (element.textContent ?? '').length };
        }).catch(() => ({ stop: true }));
        if (info.stop) break;
        if (info.length < 10000 && COOKIE_TEXT.test(info.heading)) {
          // Keep the specific element, not a positional selector that could
          // resolve to another dialog after this one is removed.
          const banner = await parent.elementHandle();
          if (banner) return { banner, button, provider: 'cookie-heading' };
        }
      }
    }
  }
  return null;
}

// One acceptance attempt per page visit, in either browser mode. Keep consent
// state only in the existing browser context, never write it back to Firefox.
export function createConsentHandler(page) {
  const report = { status: 'not_found', attempts: 0 };
  let activeBanner;
  return {
    report,
    async poll() {
      if (report.attempts) {
        const visible = await activeBanner.isVisible().catch(() => false);
        if (!visible && report.status === 'clicked') report.status = 'dismissed';
        return { blockReason: visible ? 'cookie_banner' : null };
      }
      const match = await findBanner(page);
      if (!match) return {};
      activeBanner = match.banner;
      report.provider = match.provider ?? 'generic';
      report.attempts = 1;
      report.status = 'failed';
      try {
        await match.button.click({ timeout: 3000 });
        report.status = 'clicked';
      } catch { /* Do not retry indefinitely or click unrelated page controls. */ }
      return { changed: true, blockReason: 'cookie_banner' };
    }
  };
}
