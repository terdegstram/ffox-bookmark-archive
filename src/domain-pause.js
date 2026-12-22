import { setTimeout } from 'node:timers/promises';

export function domainKey(url) {
  const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  return host === 'facebook.com' || host.endsWith('.facebook.com') ? 'facebook.com' : host;
}

// Shared by both browser modes for the whole sequential scan. Measure from
// completion, not the start of the previous navigation, including failed ones.
export function createDomainPause(delayMs = 2000, {
  now = () => performance.now(), sleep = setTimeout
} = {}) {
  const completed = new Map();
  const counts = new Map();
  const key = domainKey;
  const delay = Math.max(2000, delayMs);
  return {
    async before(url) {
      const domain = key(url);
      const count = counts.get(domain) ?? 0;
      const last = completed.get(domain);
      const requiredDelay = count > 0 && count % 30 === 0 ? Math.max(delay, 5000) : delay;
      if (last !== undefined) {
        let remaining;
        while ((remaining = requiredDelay - (now() - last)) > 0) await sleep(remaining);
      }
      // Count once per scanner-initiated navigation, not every after() call:
      // navigation completion and screenshot completion both update the clock.
      counts.set(domain, count + 1);
    },
    after(url) { completed.set(key(url), now()); }
  };
}
