import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

function resolveExecutable(executablePath) {
  const bundledPath = fileURLToPath(new URL('./chrome-win64/chrome.exe', import.meta.url));
  const resolvedPath = executablePath
    ? path.resolve(executablePath)
    : existsSync(bundledPath) ? bundledPath : undefined;
  if (resolvedPath && !existsSync(resolvedPath)) {
    throw new Error(`Browser executable not found: ${resolvedPath}`);
  }
  return resolvedPath;
}

export async function launchBrowser(executablePath, { headed = false } = {}) {
  return chromium.launch({ headless: !headed, executablePath: resolveExecutable(executablePath), handleSIGINT: false, handleSIGTERM: false });
}

export const persistentProfilePath = fileURLToPath(new URL('../.scanner-profile/', import.meta.url));

export function findInstalledChrome() {
  const candidates = [
    path.join(process.env.PROGRAMFILES ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.PROGRAMFILES ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ];
  return candidates.find(candidate => candidate && existsSync(candidate));
}

export async function openManualBrowser(url, { executablePath, profilePath = persistentProfilePath } = {}) {
  const executable = executablePath ? path.resolve(executablePath) : findInstalledChrome();
  if (!executable || !existsSync(executable)) {
    throw new Error('Installed Chrome or Edge was not found. Install Chrome, or pass --executable-path with its executable.');
  }
  await fs.mkdir(profilePath, { recursive: true });
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [
      `--user-data-dir=${profilePath}`,
      '--no-first-run',
      '--no-default-browser-check',
      url
    ], { stdio: 'inherit', windowsHide: false });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0 || code === null) resolve({ code, signal });
      else reject(new Error(`Manual browser exited with code ${code}${signal ? ` (${signal})` : ''}.`));
    });
  });
}

export async function launchPersistentContext(executablePath, { headed = false, profilePath = persistentProfilePath, handleStop = true } = {}) {
  await fs.mkdir(profilePath, { recursive: true });
  try {
    const context = await chromium.launchPersistentContext(profilePath, {
      executablePath: resolveExecutable(executablePath), headless: !headed, handleSIGINT: false, handleSIGTERM: false,
      viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true
    });
    // Allow Chrome to flush its profile on the normal terminal stop command.
    const stop = async () => {
      await context.close().catch(() => {});
      process.exit(130);
    };
    if (handleStop) process.once('SIGINT', stop);
    context.once('close', () => process.removeListener('SIGINT', stop));
    return context;
  } catch (error) {
    throw new Error(`Cannot open persistent profile ${profilePath}. Close any other scan/gallery using --perma and retry. ${error.message}`);
  }
}
