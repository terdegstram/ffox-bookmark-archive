#!/usr/bin/env node
import { discoverProfiles, readBookmarks } from './firefox.js';
import { scanBookmarks } from './scanner.js';
import { startGalleryServer } from './gallery-server.js';
import { recoverWriterLock } from './storage.js';
import { openManifestStore } from './storage.js';
import { deferredMap, normalizeDomain } from './deferred-domains.js';
import { createOutbox } from './outbox.js';
import path from 'node:path';
import { prepareDomains } from './prepare-domains.js';
import { normalizeHttpUrl } from './targets.js';

function usage() {
  console.log(`Firefox Bookmark Screenshot Scanner

Usage:
  npm start -- profiles
  npm start -- list [--profile NAME] [--filter TEXT]
  npm start -- scan --folder "Bookmarks Menu/EMAG" [options]
  npm start -- scan --url "https://example.com/page" [options]
  npm start -- scan --dry-run-url "https://example.com/page"
  npm start -- gallery [--out DIR] [--port 8765]
  npm start -- recover-lock [--out DIR]
  npm start -- deferred [--out DIR]
  npm start -- resume-domain example.com [--out DIR]
  npm start -- deliver --api-url http://127.0.0.1:8765 [--out DIR]

Options:
  --profile NAME       Firefox profile name (default: default profile)
  --folder PATH        Folder path, or an unambiguous folder name
  --out DIR            Output directory (default: output)
  --timeout MS         Navigation timeout (default: 30000)
  --delay MS           Pause between pages (default: 1500)
  --challenge-wait MS  Wait for a challenge/403/429/503 to clear (default: 20000)
  --ready-wait MS      Visual readiness timeout (default: 30000)
  --limit N            Process at most N bookmarks (useful for a test run)
  --filter TEXT        Filter listed folder paths
  --cookies-from-browser SOURCE  firefox (default) or none
  --force              Recapture previously successful bookmarks
  --headed             Start visible (default: headless with automatic headed fallback)
  --perma              Retain cookies/site data in a persistent scanner profile
  --unique-first       Prepare one URL per site in headed/perma; dwell for --challenge-wait
  --delete-removed     Disabled for safety; review candidates in the gallery
  --url URL            Scan one URL; --folder is optional
  --dry-run-url URL    Headed/perma preparation; close browser manually; no screenshot/archive writes
  --executable-path FILE  Use a specific Chromium/Chrome executable
  --port NUMBER        Local gallery port (default: 8765; 0 selects a free port)
  --service            Gallery service mode: no browser; cookies disabled unless explicitly enabled
  --api-url URL        Send scan results to a local gallery API; use FFOX_INGEST_TOKEN
  --help               Show this help
`);
}

function parseArgs(args) {
  const [command = 'help', ...rest] = args;
  const options = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (command === 'resume-domain' && !arg.startsWith('-') && !options.domain) { options.domain = arg; continue; }
    if (arg === '--help' || arg === '-h') return { command: 'help', options };
    if (arg === '--force') { options.force = true; continue; }
    if (arg === '--headed') { options.headed = true; continue; }
    if (arg === '--perma') { options.perma = true; continue; }
    if (arg === '--unique-first') { options.uniqueFirst = true; continue; }
    if (arg === '--delete-removed') { options.deleteRemoved = true; continue; }
    if (arg === '--service') { options.service = true; continue; }
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const value = rest[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    options[key] = value;
    i++;
  }
  return { command, options };
}

try {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (options.uniqueFirst && command !== 'scan') throw new Error('--unique-first is a scan option');
  if (options.deleteRemoved && command !== 'scan') throw new Error('--delete-removed is a scan option');
  if (options.service && command !== 'gallery') throw new Error('--service is a gallery option');
  if (options['dry-run-url'] && command !== 'scan') throw new Error('--dry-run-url is a scan option');
  if (options['dry-run-url'] && (options.url || options.folder || options.uniqueFirst || options['api-url'])) {
    throw new Error('--dry-run-url cannot be combined with --url, --folder, --unique-first or --api-url');
  }
  if (command === 'help') usage();
  else if (command === 'deliver') {
    if (!options['api-url']) throw new Error('deliver requires --api-url');
    const archiveDir = path.resolve(options.out ?? 'output');
    const outbox = createOutbox(archiveDir, options['api-url'], process.env.FFOX_INGEST_TOKEN);
    const store = await openManifestStore(path.join(archiveDir, '.scanner-staging'));
    try {
      if (!await outbox.flush()) process.exitCode = 1;
      else console.log('Queued results delivered.');
    } finally { await store.close(); }
  }
  else if (command === 'recover-lock') await recoverWriterLock(options.out ?? 'output');
  else if (command === 'deferred' || command === 'resume-domain') {
    const store = await openManifestStore(options.out ?? 'output');
    try {
      const domains = deferredMap(store.manifest);
      if (command === 'deferred') {
        for (const entry of Object.values(domains)) console.log(`${entry.domain}\\t${entry.detectedAt}\\t${entry.reason}\\t${entry.url}`);
        if (!Object.keys(domains).length) console.log('No deferred domains.');
      } else {
        const key = normalizeDomain(options.domain);
        if (!domains[key]) console.log(`Domain is not deferred: ${key}`);
        else { delete domains[key]; await store.save(store.manifest); console.log(`Domain resumed: ${key}`); }
      }
    } finally { await store.close(); }
  }
  else if (command === 'gallery') {
    const cookieSource = options['cookies-from-browser'] ?? (options.service ? 'none' : 'firefox');
    if (!['firefox', 'none'].includes(cookieSource)) throw new Error('--cookies-from-browser must be firefox or none');
    await startGalleryServer(options.out ?? 'output', {
      port: positiveInt(options.port, 8765, '--port', true),
      profileName: options.profile, cookieSource, executablePath: options['executable-path'], perma: options.perma ?? false,
      open: !options.service
    });
  }
  else if (command === 'profiles') {
    for (const profile of discoverProfiles()) {
      console.log(`${profile.isDefault ? '* ' : '  '}${profile.name}\t${profile.path}`);
    }
  } else if (command === 'list' || command === 'scan') {
    const profiles = discoverProfiles();
    const profile = options.profile
      ? profiles.find((item) => item.name.toLowerCase() === options.profile.toLowerCase())
      : profiles.find((item) => item.isDefault) ?? profiles[0];
    const dryRunUrl = options['dry-run-url'] ? normalizeHttpUrl(options['dry-run-url']) : undefined;
    const standalone = command === 'scan' && (options.url || dryRunUrl) && !options.folder && options['cookies-from-browser'] === 'none' && !options.profile;
    if (!profile && !standalone) throw new Error('No Firefox profile found. Select --profile NAME or use --url with --cookies-from-browser none.');
    const folders = profile ? readBookmarks(profile.path) : [];
    if (command === 'list') {
      const needle = options.filter?.toLowerCase();
      for (const folder of folders.filter((item) => !needle || item.path.toLowerCase().includes(needle))) {
        console.log(`${'  '.repeat(folder.depth)}${folder.name}  (${folder.bookmarkCount})\t${folder.path}`);
      }
      console.log(`\nProfile: ${profile.name} (${profile.path})`);
    } else if (dryRunUrl) {
      const cookieSource = options['cookies-from-browser'] ?? 'firefox';
      if (!['firefox', 'none'].includes(cookieSource)) throw new Error('--cookies-from-browser must be firefox or none');
      console.log('Preparation only: no screenshots or archive changes. Cookies/site data are saved in the persistent scanner profile.');
      await prepareDomains([{ url: dryRunUrl }], {
        executablePath: options['executable-path'],
        cookieProfilePath: cookieSource === 'firefox' ? profile?.path : undefined,
        timeoutMs: positiveInt(options.timeout, 30000, '--timeout'),
        delayMs: positiveInt(options.delay, 1500, '--delay', true),
        manualClose: true
      });
    } else {
      if (!options.folder && !options.url) throw new Error('scan requires --folder PATH or --url URL');
      const cookieSource = options['cookies-from-browser'] ?? 'firefox';
      if (!['firefox', 'none'].includes(cookieSource)) throw new Error('--cookies-from-browser must be firefox or none');
      if (options['api-url'] && options.uniqueFirst) throw new Error('--api-url cannot be used with --unique-first');
      const archiveDir = path.resolve(options.out ?? 'output');
      const outbox = options['api-url'] ? createOutbox(archiveDir, options['api-url'], process.env.FFOX_INGEST_TOKEN) : undefined;
      await scanBookmarks({
        cookieProfilePath: cookieSource === 'firefox' ? profile.path : undefined,
        bookmarkProfilePath: profile?.path,
        deleteRemoved: options.deleteRemoved ?? false,
        force: options.force ?? false,
        perma: options.perma ?? false,
        uniqueFirst: options.uniqueFirst ?? false,
        headed: options.headed ?? false,
        url: options.url,
        folders,
        folderPath: options.folder,
        outputDir: outbox ? path.join(archiveDir, '.scanner-staging') : archiveDir,
        outbox,
        executablePath: options['executable-path'],
        timeoutMs: positiveInt(options.timeout, 30000, '--timeout'),
        delayMs: positiveInt(options.delay, 1500, '--delay', true),
        challengeWaitMs: positiveInt(options['challenge-wait'], 20000, '--challenge-wait', true),
        readyWaitMs: positiveInt(options['ready-wait'], 30000, '--ready-wait'),
        limit: options.limit ? positiveInt(options.limit, undefined, '--limit') : Infinity
      });
    }
  } else {
    usage();
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}

function positiveInt(value, fallback, name, allowZero = false) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < (allowZero ? 0 : 1)) throw new Error(`${name} must be ${allowZero ? 'zero or a positive' : 'a positive'} integer`);
  return n;
}
