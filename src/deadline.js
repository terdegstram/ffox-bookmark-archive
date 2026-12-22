// Playwright evaluate/title and arbitrary callbacks have no built-in timeout.
// Limit them using a Node timer, independent of the page's JS event loop.
export async function withDeadline(operation, ms, label = 'Page operation') {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`${label} exceeded ${Math.max(1, ms)}ms`);
          error.name = 'TimeoutError';
          reject(error);
        }, Math.max(1, ms));
      })
    ]);
  } finally { clearTimeout(timer); }
}
