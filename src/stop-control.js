export function createStopControl(signal) {
  const controller = new AbortController();
  const request = () => {
    if (!controller.signal.aborted) {
      console.log('\nStopping: saving progress and closing the browser. Please wait.');
      controller.abort();
    }
  };
  process.on('SIGINT', request);
  process.on('SIGTERM', request);
  signal?.addEventListener('abort', request, { once: true });
  if (signal?.aborted) request();
  return {
    signal: controller.signal,
    get stopped() { return controller.signal.aborted; },
    dispose() {
      process.removeListener('SIGINT', request);
      process.removeListener('SIGTERM', request);
      signal?.removeEventListener('abort', request);
    }
  };
}

export function isNetworkUnavailable(error) {
  return /net::ERR_(INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_ACCESS_DENIED|PROXY_CONNECTION_FAILED|NAME_NOT_RESOLVED)/.test(error.message ?? error);
}
