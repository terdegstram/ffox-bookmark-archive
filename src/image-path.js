// Legacy URL hashes and immutable hash.UUID captures are both supported.
export const screenshotNamePattern = '[a-f0-9]{64}(?:\\.[a-f0-9-]{36})?(?:\\.(?:headless|headed))?(?:\\.diagnostic)?\\.png';
export const screenshotPathPattern = new RegExp(`^screenshots/${screenshotNamePattern}$`);
