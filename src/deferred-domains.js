import { domainKey } from './domain-pause.js';

export function deferredMap(manifest) {
  if (manifest.deferredDomains === undefined) manifest.deferredDomains = {};
  if (!manifest.deferredDomains || typeof manifest.deferredDomains !== 'object' || Array.isArray(manifest.deferredDomains)) {
    throw new Error('Invalid deferredDomains in manifest');
  }
  return manifest.deferredDomains;
}

export function deferChallenge(manifest, url, result) {
  const domains = deferredMap(manifest);
  const key = domainKey(url);
  domains[key] = { domain: key, reason: 'human_verification', detectedAt: new Date().toISOString(),
    url, finalUrl: result.finalUrl ?? null, httpStatus: result.httpStatus ?? null };
  return domains[key];
}

export function normalizeDomain(input) {
  if (!input || /[/?#@]/.test(input)) throw new Error('Specify a hostname, e.g. example.com');
  const parsed = new URL(`http://${input}`);
  if (parsed.port || parsed.hostname !== input.toLowerCase().replace(/\.$/, '')) throw new Error('Specify a hostname without a port');
  return domainKey(parsed.href);
}
