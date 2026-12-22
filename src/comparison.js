import fs from 'node:fs/promises';
import path from 'node:path';
import { scanBookmarks } from './scanner.js';
import { createDomainPause } from './domain-pause.js';
import { discoverProfiles } from './firefox.js';
import { domainKey } from './domain-pause.js';
import { deferredMap, deferChallenge } from './deferred-domains.js';
import { openManifestStore } from './storage.js';

export function createComparisons(outputDir, options = {}) {
  const jobs = new Map();
  const pause = createDomainPause(2000);
  let queue = Promise.resolve();
  const shutdown = new AbortController();
  const summarize = (id, result) => {
    const image = result.screenshot ?? result.diagnosticScreenshot;
    return { state: 'done', result: {
      status: result.status, httpStatus: result.httpStatus, date: result.scannedAt,
      image: image ? `/checks/${id}/${image}` : null,
      diagnostic: !result.screenshot && Boolean(image),
      error: result.error, title: result.pageTitle, finalUrl: result.finalUrl
    } };
  };
  return {
    stop() { shutdown.abort(); return queue; },
    async get(id) {
      if (jobs.has(id)) return jobs.get(id);
      try {
        const stored = JSON.parse(await fs.readFile(path.join(outputDir, 'checks', id, 'manifest.json'), 'utf8'));
        return summarize(id, stored.bookmarks[0]);
      } catch (error) {
        if (error.code === 'ENOENT') return { state: 'idle' };
        return { state: 'failed', error: 'Не може да се прочете последната проверка.' };
      }
    },
    start(id, bookmark) {
      const existing = jobs.get(id);
      if (existing && ['queued', 'running'].includes(existing.state)) return existing;
      const job = { state: 'queued', progress: 'queued' };
      jobs.set(id, job);
      queue = queue.then(async () => {
        if (shutdown.signal.aborted) { job.state = 'failed'; job.error = 'Сървърът е спрян; проверката не е изпълнена.'; return; }
        job.state = 'running';
        try {
          const archive = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
          if (deferredMap(archive)[domainKey(bookmark.url)]) {
            job.state = 'failed';
            job.error = `Домейнът ${domainKey(bookmark.url)} е отложен заради проверка за човек. Разреши го изрично, преди нова проверка.`;
            return;
          }
          let cookieProfilePath;
          if (options.cookieSource !== 'none') {
            const profiles = discoverProfiles();
            const profile = options.profileName
              ? profiles.find(p => p.name === options.profileName)
              : profiles.find(p => p.isDefault) ?? profiles[0];
            if (!profile) throw new Error('Firefox профилът не е намерен. Стартирай gallery с --profile NAME или --cookies-from-browser none.');
            cookieProfilePath = profile.path;
          }
          const results = await scanBookmarks({
            folders: [{ name: 'Comparison', path: 'Comparison', bookmarks: [bookmark] }],
            folderPath: 'Comparison', outputDir: path.join(outputDir, 'checks', id),
            timeoutMs: 30000, delayMs: 2000, limit: 1, force: true,
            challengeWaitMs: 20000, readyWaitMs: 30000,
            executablePath: options.executablePath, cookieProfilePath,
            perma: options.perma ?? false,
            historySource: 'comparison',
            autoFallback: false, fullPage: false, sharedDomainPause: pause,
            onProgress: progress => { job.progress = progress; },
            signal: shutdown.signal
          });
          const result = results.find(r => r.guid === bookmark.guid);
          if (result?.status === 'challenge') {
            const archiveStore = await openManifestStore(outputDir);
            try {
              deferChallenge(archiveStore.manifest, bookmark.url, result);
              await archiveStore.save(archiveStore.manifest);
            } finally { await archiveStore.close(); }
          }
          Object.assign(job, summarize(id, result));
        } catch (error) {
          job.state = 'failed';
          job.error = error.message;
        }
      });
      return job;
    }
  };
}
