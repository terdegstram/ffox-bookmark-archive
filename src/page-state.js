import { findHumanCheckbox } from './human-check.js';
import { withDeadline } from './deadline.js';

export function isChallenge(text, title) {
  const sample = `${title}\n${text}`.toLowerCase();
  return /checking your browser|verify you are human|cf-challenge|challenge-platform/.test(sample)
    || /^(just a moment|attention required)/i.test(title.trim());
}

export async function waitForPageState(page, getResponse, waitMs, onWait = () => {}, {
  headed = false, onHumanClick = () => {}
} = {}) {
  const deadline = Date.now() + waitMs;
  let notified = false;
  let humanCheckClick = 'not_attempted';
  while (true) {
    const title = await withDeadline(() => page.title(), Math.min(3000, Math.max(1, deadline - Date.now())), 'Page title').catch(() => '');
    const text = await page.locator('body').innerText({ timeout: 1000 }).catch(() => '');
    const response = getResponse();
    const httpStatus = response?.status() ?? null;
    const challenge = isChallenge(text.slice(0, 5000), title);
    const pending = challenge || [403, 429, 503].includes(httpStatus);
    const remaining = deadline - Date.now();
    if (!pending || remaining <= 0) return { title, httpStatus, challenge, humanCheckClick };
    if (!notified) { onWait(); notified = true; }
    if (headed && humanCheckClick === 'not_attempted' && (challenge || httpStatus === 403)) {
      const checkbox = await withDeadline(() => findHumanCheckbox(page), Math.min(3000, Math.max(1, deadline - Date.now())), 'Human-check inspection').catch(() => null);
      if (checkbox) {
        // Mark before trying so a failed click never becomes an endless loop.
        humanCheckClick = 'failed';
        try {
          await checkbox.click({ timeout: Math.max(1, Math.min(2000, deadline - Date.now())) });
          humanCheckClick = 'clicked';
        } catch { /* Leave the visible window for a manual check if needed. */ }
        onHumanClick(humanCheckClick);
      }
    }
    // Let a JS challenge navigate naturally; do not reload it mid-check.
    await page.waitForTimeout(Math.max(0, Math.min(1000, deadline - Date.now())));
  }
}
