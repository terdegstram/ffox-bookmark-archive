import { withDeadline } from './deadline.js';

export async function waitForVisualReady(page, timeoutMs = 30000, beforeSample = async () => ({}), { minWaitMs = 1500 } = {}) {
  const started = Date.now();
  let stableSince = started;
  let previous;
  let reasons = ['content_not_stable'];
  while (Date.now() - started < timeoutMs) {
    let interaction;
    try {
      interaction = await withDeadline(beforeSample, Math.min(5000, timeoutMs - (Date.now() - started)), 'Consent inspection');
    } catch (error) {
      if (error.name === 'TimeoutError') return { ready: false, waitedMs: Date.now() - started, reasons: ['consent_inspection_timeout'] };
      throw error;
    }
    if (interaction.changed) stableSince = Date.now();
    const sample = await withDeadline(() => page.evaluate(() => {
      const visible = (element) => {
        if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const r = element.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0
          && r.top < innerHeight && r.left < innerWidth;
      };
      const root = document.querySelector('main, [role="main"]') ?? document.body;
      if (!root) return { reasons: ['missing_body'], signature: '' };
      const text = root.innerText.trim();
      const sparse = text.length < 120;
      const candidates = document.querySelectorAll('[aria-busy="true"], [role="progressbar"], [class*="load" i], [class*="spin" i], [class*="skeleton" i], [id*="load" i], [id*="spin" i]');
      let loading = false;
      for (const el of candidates) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        const area = Math.min(r.width, innerWidth) * Math.min(r.height, innerHeight);
        const center = r.left < innerWidth * .65 && r.right > innerWidth * .35
          && r.top < innerHeight * .65 && r.bottom > innerHeight * .35;
        const marker = `${el.id} ${el.getAttribute('class') ?? ''}`;
        const explicit = el.getAttribute('aria-busy') === 'true' || el.getAttribute('role') === 'progressbar';
        const named = /(^|[\s_-])(loader|loading|preloader|spinner|skeleton)([\s_-]|$)/i.test(marker);
        // Exclude broad names such as "download" or "lazyloaded", and small
        // peripheral widgets. A centered spinner may be tiny within an overlay.
        if ((explicit || named) && (sparse || area > innerWidth * innerHeight * .2 || (center && (explicit || /spinner|loader/i.test(marker))))) {
          loading = true;
          break;
        }
      }
      const images = [...root.querySelectorAll('img')].filter((img) => {
        const r = img.getBoundingClientRect();
        return visible(img) && r.width >= 100 && r.height >= 100;
      });
      const pendingImages = images.filter((img) => !img.complete).length;
      const reasons = [];
      if (loading || (sparse && /^(loading|please wait|зареждане|моля изчакайте)[\s.…!]*$/i.test(text))) reasons.push('visible_loader');
      if (pendingImages) reasons.push('pending_images');
      if (!text && !images.some((img) => img.complete && img.naturalWidth > 0)
        && !root.querySelector('canvas, video, svg')) reasons.push('empty_content');
      const rect = root.getBoundingClientRect();
      // Coarse dimensions tolerate small animations; text content and media
      // counts detect replacing a skeleton with the real page.
      const signature = JSON.stringify([Math.round(rect.width / 8), Math.round(rect.height / 8),
        text.slice(0, 4000), images.length, pendingImages, location.href]);
      return { reasons, signature };
    }), Math.min(3000, timeoutMs - (Date.now() - started)), 'Visual inspection')
      .catch(error => ({ reasons: [error.name === 'TimeoutError' ? 'visual_inspection_timeout' : 'page_navigating'], signature: '' }));
    if (sample.reasons.includes('visual_inspection_timeout')) return { ready: false, waitedMs: Date.now() - started, reasons: sample.reasons };
    reasons = sample.reasons;
    if (interaction.blockReason) reasons.push(interaction.blockReason);
    if (sample.signature !== previous || reasons.length) stableSince = Date.now();
    previous = sample.signature;
    if (!reasons.length && Date.now() - stableSince >= 1500 && Date.now() - started >= minWaitMs) {
      return { ready: true, waitedMs: Date.now() - started, reasons: [] };
    }
    await page.waitForTimeout(Math.min(500, Math.max(0, timeoutMs - (Date.now() - started))));
  }
  return { ready: false, waitedMs: Date.now() - started, reasons: reasons.length ? reasons : ['content_not_stable'] };
}
