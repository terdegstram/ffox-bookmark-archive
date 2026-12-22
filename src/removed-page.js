// At most two intervening words. Unicode boundaries avoid \b's Cyrillic issue.
const REMOVED = /(?<![\p{L}\p{N}_])обява(?:та)?(?:\s+[\p{L}\p{N}_-]+){0,2}\s+е\s+била\s+изтрита(?![\p{L}\p{N}_])/iu;
const FORBIDDEN = /^(?:(?:http(?:\s+error)?|error|грешка)\s*[:\-]?\s*)?403(?:\s*[-:–]?\s*(?:forbidden|access denied|достъпът е забранен|забранен достъп))?\s*[.!]?$/iu;

export function removedPageReason({ httpStatus, title = '', text = '' }) {
  if (httpStatus === 403) return 'http_403';
  const heading = title.trim();
  const openingLines = text.trim().split(/\r?\n/).slice(0, 3).map(line => line.trim());
  if (FORBIDDEN.test(heading) || openingLines.some(line => FORBIDDEN.test(line))) return 'message_403';
  if (REMOVED.test(`${title}\n${text}`)) return 'listing_deleted';
  return null;
}

export function deletionReason(result) {
  if (['interrupted', 'network_unavailable', 'timeout', 'navigation_error'].includes(result.status)) return null;
  return result.httpStatus === 403 ? 'http_403' : result.removedReason ?? null;
}
