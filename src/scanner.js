import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { launchBrowser, launchPersistentContext, persistentProfilePath } from './browser.js';
import { importFirefoxCookies } from './cookies.js';
import { navigate } from './navigation.js';
import { waitForPageState } from './page-state.js';
import { waitForVisualReady } from './readiness.js';
import { createDomainPause } from './domain-pause.js';
import { createConsentHandler } from './consent.js';
import { firstPerDomain, prepareDomains } from './prepare-domains.js';
import { withDeadline } from './deadline.js';
import { openManifestStore, preserveSuccessfulCapture, flushImage, atomicWrite } from './storage.js';
import { createStopControl, isNetworkUnavailable } from './stop-control.js';
import { selectTargets } from './targets.js';
import { removedPageReason } from './removed-page.js';
import { appendCheck } from './history.js';
import { reviewForResult } from './removal-review.js';
import { deferredMap, deferChallenge } from './deferred-domains.js';
import { domainKey } from './domain-pause.js';

export async function scanBookmarks({ folders, folderPath, outputDir, timeoutMs, delayMs, limit, executablePath, cookieProfilePath, force = false, headed = false, url, challengeWaitMs = 20000, readyWaitMs = 30000, autoFallback = true, fullPage = true, sharedDomainPause, onProgress = () => {}, perma = false, uniqueFirst = false, signal, deleteRemoved = false, bookmarkProfilePath, historySource = 'scan', outbox }) {
  if (deleteRemoved) throw new Error('--delete-removed is disabled: review candidates in the gallery; Firefox bookmarks are never deleted by this scanner.');
  const { selectedFolder, targets } = selectTargets(folders, folderPath, url);
  const queue = (uniqueFirst ? firstPerDomain(targets) : targets).slice(0, limit);
  if (uniqueFirst) {
    let existing;
    try { existing = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const blocked = existing ? deferredMap(existing) : {};
    const eligible = queue.filter(item => {
      if (!blocked[domainKey(item.url)]) return true;
      console.log(`DEFERRED ${domainKey(item.url)} — ${item.url}`);
      return false;
    });
    return prepareDomains(eligible, { executablePath, cookieProfilePath, timeoutMs, delayMs, challengeWaitMs });
  }
  const store = await openManifestStore(outputDir);
  const stop = createStopControl(signal);
  const manifestPath = path.join(outputDir, 'manifest.json');
  const manifest = store.manifest;
  let deferred;
  try { deferred = deferredMap(manifest); }
  catch (error) { await store.close(); stop.dispose(); throw error; }
  manifest.selectedFolder = selectedFolder;
  const results = new Map(manifest.bookmarks.map((item) => [item.guid, item]));
  const domainPause = sharedDomainPause ?? createDomainPause(Math.max(2000, delayMs));
  let browser, context, activePage;
  let fallbackBrowser;
  let fallbackContext;
  let consecutiveNavigationFailures = 0;
  const closeActive = () => { activePage?.close().catch(() => {}); };
  stop.signal.addEventListener('abort', closeActive);
  try {
    await fs.mkdir(path.join(outputDir, 'screenshots'), { recursive: true });
    if (outbox) await outbox.flush();
    manifest.run = { status: 'running', startedAt: new Date().toISOString(), pending: null };
    await store.save(manifest);
    onProgress('browser');
    browser = perma ? null : await launchBrowser(executablePath, { headed });
    context = perma ? await launchPersistentContext(executablePath, { headed, handleStop: false })
      : await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
    const seedMarker = path.join(persistentProfilePath, 'firefox-cookie-import.json');
    const alreadySeeded = perma && await fs.access(seedMarker).then(() => true, () => false);
    if (perma) console.log(`Persistent profile: ${persistentProfilePath}`);
    if (cookieProfilePath && !alreadySeeded) {
      const { imported, rejected, skipped } = await importFirefoxCookies(context, cookieProfilePath);
      console.log(`Firefox cookies: ${imported} imported, ${rejected} rejected; skipped: ${skipped.expired} expired, ${skipped.isolated} container/partitioned, ${skipped.invalid} invalid.`);
      if (perma) await atomicWrite(seedMarker, JSON.stringify({ importedAt: new Date().toISOString() }));
    }
    for (let index = 0; index < queue.length; index++) {
      if (stop.stopped) break;
      const bookmark = queue[index];
      if (deferred[domainKey(bookmark.url)]) {
        console.log(`[${index + 1}/${queue.length}] DEFERRED ${domainKey(bookmark.url)} — ${bookmark.url}`);
        manifest.run.deferredCount = (manifest.run.deferredCount ?? 0) + 1;
        continue; // Never overwrite an earlier successful result or its history.
      }
      const previous = results.get(bookmark.guid);
      if (!force && previous?.url === bookmark.url && previous?.cookieSource === (cookieProfilePath ? 'firefox' : 'none') && previous?.status === 'success' && previous.screenshot && await fs.access(path.join(outputDir, previous.screenshot)).then(() => true, () => false)) {
        console.log(`[${index + 1}/${queue.length}] SKIP ${bookmark.url}`);
        continue;
      }
      manifest.run.pending = { guid: bookmark.guid, url: bookmark.url };
      await store.save(manifest);
      const fileName = `${createHash('sha256').update(bookmark.url).digest('hex')}.${randomUUID()}.png`;
      const relativeScreenshot = path.join('screenshots', fileName).replaceAll('\\', '/');
      let result;
      const attemptHistory = [];
      for (const visible of headed ? [true] : autoFallback ? [false, true] : [false]) {
        let activeContext = context;
        if (visible && !headed) {
          console.log(`[${index + 1}/${queue.length}] HEADED FALLBACK ${bookmark.url}`);
          try {
            if (perma) {
              // Chrome cannot open the same user-data directory twice. Close
              // cleanly to flush cookies, then reopen it and stay headed.
              await context.close();
              context = await launchPersistentContext(executablePath, { headed: true, handleStop: false });
              activeContext = context;
              headed = true;
            } else {
            if (!fallbackContext) {
              fallbackBrowser = await launchBrowser(executablePath, { headed: true });
              fallbackContext = await fallbackBrowser.newContext({
                viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true,
                storageState: await context.storageState()
              });
            }
            activeContext = fallbackContext;
            }
          } catch (error) {
            if (perma) throw error;
            // Keep the original failure and continue the batch if the visible
            // browser cannot start (e.g. no desktop session).
            result.fallbackError = error.message;
            await fallbackBrowser?.close().catch(() => {});
            fallbackBrowser = undefined;
            fallbackContext = undefined;
            break;
          }
        }
      result = {
        guid: bookmark.guid, title: bookmark.title, url: bookmark.url,
        cookieSource: cookieProfilePath ? 'firefox' : 'none',
        persistentProfile: perma,
        folderPath: bookmark.folderPath, position: bookmark.position,
        status: 'error', screenshot: null, scannedAt: new Date().toISOString(), error: null
      };
      const page = await activeContext.newPage();
      activePage = page;
      let navigationResponse;
      page.on('response', (response) => {
        if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) {
          navigationResponse = response;
        }
      });
      result.attempts = 1;
      result.browserMode = visible ? 'headed' : 'headless';
      page.setDefaultNavigationTimeout(timeoutMs);
      try {
        onProgress('loading');
        const response = await navigate(page, bookmark.url, timeoutMs, () => {
          navigationResponse = undefined;
          result.attempts++;
          console.log(`[${index + 1}/${queue.length}] RETRY after 5 seconds: ${bookmark.url}`);
        }, domainPause, stop.signal);
        await page.waitForTimeout(Math.min(1200, Math.max(300, delayMs)));
        const state = await waitForPageState(page, () => navigationResponse ?? response, challengeWaitMs, () => {
          onProgress('protection');
          console.log(`[${index + 1}/${queue.length}] WAIT up to ${challengeWaitMs / 1000}s for protection/HTTP error: ${bookmark.url}`);
        }, {
          headed: visible,
          onHumanClick: (status) => console.log(`[${index + 1}/${queue.length}] HUMAN CHECK ${status}; waiting for verification: ${bookmark.url}`)
        });
        result.humanCheckClick = state.humanCheckClick;
        result.httpStatus = state.httpStatus;
        result.finalUrl = page.url();
        result.pageTitle = state.title;
        result.browserMode = visible ? 'headed' : 'headless';
        if (state.challenge) {
          result.status = 'challenge';
          result.error = 'Page appears to show a Cloudflare or human-verification challenge';
        } else if (state.httpStatus >= 400) {
          result.status = 'http_error';
          result.error = `HTTP ${state.httpStatus}`;
        } else {
          onProgress('readiness');
          const consent = createConsentHandler(page);
          // Give delayed consent widgets time to appear even on an otherwise
          // stable page, while continuing to poll and dismiss them.
          result.readiness = await waitForVisualReady(page, readyWaitMs, () => consent.poll(), { minWaitMs: 5000 });
          result.cookieConsent = consent.report;
          if (consent.report.attempts) console.log(`[${index + 1}/${queue.length}] COOKIES ${consent.report.status}: ${bookmark.url}`);
          result.status = result.readiness.ready ? 'success' : 'loading_timeout';
          if (!result.readiness.ready) result.error = `Visual readiness timeout: ${result.readiness.reasons.join(', ')}`;
          // Navigation can also happen during readiness polling.
          result.httpStatus = navigationResponse?.status() ?? result.httpStatus;
          result.finalUrl = page.url();
          result.pageTitle = await withDeadline(() => page.title(), 3000, 'Page title').catch(() => '');
          if (result.httpStatus >= 400) {
            result.status = 'http_error';
            result.error = `HTTP ${result.httpStatus}`;
          }
        }
        const visibleText = await page.locator('body').innerText({ timeout: 1500 }).catch(() => '');
        result.removedReason = removedPageReason({ httpStatus: result.httpStatus, title: result.pageTitle, text: visibleText });
        if (result.removedReason && result.status === 'success') {
          result.status = 'removed';
          result.error = `Page indicates removal/access denial: ${result.removedReason}`;
        }
        // Capture HTTP errors/challenges as diagnostics without marking them as
        // successful or overwriting an earlier usable screenshot.
        const capturePath = result.status === 'success' ? relativeScreenshot
          : relativeScreenshot.replace(/\.png$/, `.${result.browserMode}.diagnostic.png`);
        try {
          onProgress('screenshot');
          await page.screenshot({ path: path.join(outputDir, capturePath), fullPage, animations: 'disabled', timeout: timeoutMs });
          await flushImage(path.join(outputDir, capturePath));
          if (result.status === 'success') result.screenshot = capturePath;
          else result.diagnosticScreenshot = capturePath;
        } catch (error) {
          if (result.status === 'success') throw error;
          result.screenshotError = error.message;
        }
      } catch (error) {
        result.httpStatus = navigationResponse?.status() ?? null;
        result.status = stop.stopped ? 'interrupted' : isNetworkUnavailable(error) ? 'network_unavailable' : result.httpStatus >= 400 ? 'http_error'
          : error.name === 'TimeoutError' || /timeout/i.test(error.message) ? 'timeout' : 'navigation_error';
        result.error = error.message;
        result.finalUrl = page.url();
        result.pageTitle = stop.stopped ? '' : await withDeadline(() => page.title(), 3000, 'Page title').catch(() => '');
        const diagnosticPath = relativeScreenshot.replace(/\.png$/, `.${result.browserMode}.diagnostic.png`);
        if (!stop.stopped && result.status !== 'network_unavailable') {
        try {
          await page.screenshot({ path: path.join(outputDir, diagnosticPath), timeout: Math.min(timeoutMs, 5000) });
          await flushImage(path.join(outputDir, diagnosticPath));
          result.diagnosticScreenshot = diagnosticPath;
        } catch (captureError) {
          result.screenshotError = captureError.message;
        }
        }
      } finally {
        // Count the complete capture/check phase as part of this visit too.
        domainPause.after(bookmark.url);
        if (/^https?:\/\//i.test(page.url())) domainPause.after(page.url());
        await withDeadline(() => page.close(), 5000, 'Close page').catch(error => console.error(error.message));
        activePage = undefined;
      }
      attemptHistory.push({ ...result });
      if (result.status === 'success' || result.status === 'challenge' || stop.stopped || result.status === 'network_unavailable') break;
      }
      result.attemptHistory = attemptHistory;
      result.attempts = attemptHistory.reduce((sum, attempt) => sum + attempt.attempts, 0);
      result = preserveSuccessfulCapture(previous, result);
      result = appendCheck(previous, result, historySource);
      if (historySource === 'scan') result.removalReview = reviewForResult(previous, result);
      results.set(bookmark.guid, result);
      manifest.bookmarks = [...results.values()];
      manifest.scannedAt = new Date().toISOString();
      manifest.run.pending = null;
      if (result.status === 'challenge') {
        const entry = deferChallenge(manifest, bookmark.url, result);
        console.log(`DOMAIN DEFERRED ${entry.domain} — human verification; remaining URLs will not be opened.`);
      }
      // Durable outbox is created before the staging checkpoint. A crash can
      // duplicate work but cannot silently lose a completed, queued result.
      if (outbox) await outbox.enqueue(bookmark, result, outputDir);
      await store.save(manifest);
      if (outbox) await outbox.flush();
      // A human challenge is not evidence of a removed listing, even with 403.
      if (result.removalReview?.state === 'pending') console.log(`REVIEW CANDIDATE ${result.removalReview.reason}: ${bookmark.url}`);
      console.log(`[${index + 1}/${queue.length}] ${result.status.toUpperCase()} ${bookmark.url}${result.error ? ` — ${result.error}` : ''}`);
      consecutiveNavigationFailures = ['timeout', 'navigation_error'].includes(result.status) && !result.httpStatus
        ? consecutiveNavigationFailures + 1 : 0;
      if (result.status === 'network_unavailable') {
        manifest.run.status = 'network_unavailable';
        console.log('Network unavailable or DNS failure. Remaining bookmarks are untouched. Resume with the same command when the connection is restored.');
        break;
      }
      if (consecutiveNavigationFailures >= 3) {
        manifest.run.status = 'connection_suspected';
        console.log('Three consecutive navigation failures without an HTTP response. Stopping to avoid marking the whole collection as failed; check the connection before resuming.');
        break;
      }
      if (index < queue.length - 1 && delayMs && !stop.stopped) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    if (manifest.run.status === 'running') manifest.run.status = stop.stopped ? 'interrupted' : 'completed';
    manifest.run.finishedAt = new Date().toISOString();
    await store.save(manifest);
  } catch (error) {
    if (manifest.run) {
      manifest.run.status = stop.stopped ? 'interrupted' : 'failed';
      manifest.run.error = error.message;
      await store.save(manifest).catch(saveError => console.error(`Progress not committed: ${saveError.message}`));
    }
    if (!stop.stopped) throw error;
  } finally {
    stop.signal.removeEventListener('abort', closeActive);
    await withDeadline(async () => { await fallbackBrowser?.close(); await context?.close(); await browser?.close(); }, 10000, 'Close browser')
      .catch(error => console.error(error.message));
    try { await store.close(); } finally { stop.dispose(); }
  }
  const selectedGuids = new Set(queue.map(item => item.guid));
  const summary = [...results.values()].filter(item => selectedGuids.has(item.guid));
  const counts = Object.groupBy(summary, (item) => item.status);
  console.log(`\nScan ${manifest.run.status}. Results: ${manifestPath}`);
  for (const [status, items] of Object.entries(counts)) console.log(`  ${status}: ${items.length}`);
  return manifest.bookmarks;
}
