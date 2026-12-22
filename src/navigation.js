// Bounded retry for transient transport failures. Do not keep retrying explicit
// access denials (401/403), missing pages, or human-verification challenges.
export async function navigate(page, url, timeoutMs, onRetry = () => {}, domainPause, signal) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      signal?.throwIfAborted();
      await domainPause?.before(url);
      signal?.throwIfAborted();
      try {
        return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      } finally {
        domainPause?.after(url);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      const transient = /net::ERR_HTTP_RESPONSE_CODE_FAILURE|net::ERR_CONNECTION_RESET|net::ERR_CONNECTION_CLOSED/.test(error.message)
        || error.name === 'TimeoutError';
      if (!transient || attempt === 2) throw error;
      onRetry();
      await page.waitForTimeout(5000);
    }
  }
}
