import { randomUUID } from 'node:crypto';

// Keep old manifests readable and import only what they actually contain.
// Older runs that were overwritten before history existed cannot be recreated.
function legacyCheck(record) {
  if (!record?.status && !record?.screenshot && !record?.lastSuccessful?.screenshot) return [];
  const checks = [];
  const previous = record.lastSuccessful;
  if (previous?.screenshot && previous.screenshot !== record.screenshot) {
    checks.push({
      id: randomUUID(), source: 'legacy', url: record.url,
      checkedAt: previous.scannedAt ?? null, status: 'success',
      screenshot: previous.screenshot, pageTitle: previous.title ?? null
    });
  }
  if (record.status || record.screenshot) checks.push({
    id: randomUUID(), source: 'legacy', url: record.url,
    checkedAt: record.scannedAt ?? null, status: record.status ?? 'unknown',
    screenshot: record.screenshot ?? null, diagnosticScreenshot: record.diagnosticScreenshot ?? null,
    httpStatus: record.httpStatus ?? null, pageTitle: record.pageTitle ?? null,
    finalUrl: record.finalUrl ?? null, error: record.error ?? null,
    attempts: record.attempts ?? null, browserMode: record.browserMode ?? null
  });
  return checks;
}

export function historyForDisplay(record) {
  if (record?.checkHistory !== undefined && !Array.isArray(record.checkHistory)) {
    throw new Error('Invalid bookmark checkHistory');
  }
  return record?.checkHistory ?? legacyCheck(record);
}

export function appendCheck(previous, result, source = 'scan') {
  if (previous?.checkHistory !== undefined && !Array.isArray(previous.checkHistory)) {
    throw new Error('Invalid bookmark checkHistory; refusing to overwrite history');
  }
  const checks = previous?.checkHistory ? [...previous.checkHistory] : legacyCheck(previous);
  const check = {
    id: randomUUID(), source, url: result.url, checkedAt: result.scannedAt ?? null,
    status: result.status ?? 'unknown', httpStatus: result.httpStatus ?? null,
    screenshot: result.screenshot ?? null, diagnosticScreenshot: result.diagnosticScreenshot ?? null,
    pageTitle: result.pageTitle ?? null, finalUrl: result.finalUrl ?? null,
    error: result.error ?? null, attempts: result.attempts ?? null,
    browserMode: result.browserMode ?? null,
    attemptHistory: result.attemptHistory ?? []
  };
  checks.push(check);
  return { ...result, checkHistory: checks };
}
