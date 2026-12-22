import fs from 'node:fs/promises';
import path from 'node:path';
import { launchPersistentContext, openManualBrowser, persistentProfilePath } from './browser.js';
import { importFirefoxCookies } from './cookies.js';
import { domainKey, createDomainPause } from './domain-pause.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { withDeadline } from './deadline.js';
import { isNetworkUnavailable } from './stop-control.js';
import { atomicWrite } from './storage.js';

export function firstPerDomain(bookmarks) {
  const seen = new Set();
  return bookmarks.filter(bookmark => {
    const key = domainKey(bookmark.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function waitForBrowserClose(context) {
  return new Promise(resolve => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    context.once('close', finish);
    context.browser()?.once('disconnected', finish);
  });
}

export async function prepareDomains(bookmarks, {
  executablePath, cookieProfilePath, timeoutMs = 30000, delayMs = 2000,
  profilePath = persistentProfilePath, challengeWaitMs = 20000, manualClose = false
} = {}) {
  for (const [index, bookmark] of bookmarks.entries()) console.log(`[${index + 1}/${bookmarks.length}] ${domainKey(bookmark.url)} — ${bookmark.url}`);
  if (!bookmarks.length) return [];
  if (manualClose) {
    console.log('Complete verification/login manually in the installed browser. Close its window to save the profile and finish.');
    await openManualBrowser(bookmarks[0].url, { executablePath, profilePath });
    console.log(`Prepared 1 of 1 sites. Profile saved: ${profilePath}`);
    return [];
  }
  const context = await launchPersistentContext(executablePath, { headed: true, profilePath });
  try {
    const marker = path.join(profilePath, 'firefox-cookie-import.json');
    if (cookieProfilePath && !await fs.access(marker).then(() => true, () => false)) {
      const report = await importFirefoxCookies(context, cookieProfilePath);
      console.log(`Firefox cookies: ${report.imported} imported.`);
      await atomicWrite(marker, JSON.stringify({ importedAt: new Date().toISOString() }));
    }
    const pause = createDomainPause(delayMs);
    let completed = 0;
    for (const [index, bookmark] of bookmarks.entries()) {
      const page = await context.newPage();
      let offline = false;
      try {
        console.log(`\n[${index + 1}/${bookmarks.length}] PREPARE ${domainKey(bookmark.url)}`);
        await pause.before(bookmark.url);
        try {
          await withDeadline(() => page.goto(bookmark.url, { waitUntil: 'domcontentloaded', timeout: timeoutMs }), timeoutMs + 1000, 'Preparation navigation');
        } catch (error) { console.log(`Navigation: ${error.message}`); offline = isNetworkUnavailable(error); }
        if (!offline) {
          if (manualClose) {
            console.log('Complete verification/login manually. There is no dwell timeout: close the entire browser window to save the profile and finish.');
            await waitForBrowserClose(context);
          } else {
            console.log(`Accept consent/login prompts in the browser. Continuing automatically in ${challengeWaitMs / 1000}s (--challenge-wait).`);
            await sleep(challengeWaitMs);
          }
          completed++;
        }
      } finally {
        pause.after(bookmark.url);
        console.log('Closing page...');
        await page.close().catch(() => {});
      }
      if (offline) { console.log('Network unavailable. Preparation stopped; remaining sites were not visited.'); break; }
      if (index < bookmarks.length - 1) await new Promise(resolve => setTimeout(resolve, Math.max(2000, delayMs)));
    }
    console.log(`Prepared ${completed} of ${bookmarks.length} sites. Profile saved: ${profilePath}`);
    return [];
  } finally {
    await context.close();
  }
}
