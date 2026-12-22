// Locate a real checkbox, not guessed coordinates on a verification iframe.
// Closed shadow DOM or a challenge without an accessible checkbox is left alone.
export async function findHumanCheckbox(page) {
  const scopes = [page.getByRole('checkbox', {
    name: /verify.*human|confirm.*human|потвърд.*човек|провер.*човек/i
  })];
  for (const frame of page.frames()) {
    try {
      const url = new URL(frame.url());
      if (url.protocol === 'https:' && url.hostname === 'challenges.cloudflare.com') {
        scopes.push(frame.getByRole('checkbox'));
      }
    } catch { /* about:blank and detached frames are not verification frames. */ }
  }
  for (const scope of scopes) {
    for (const checkbox of await scope.all()) {
      if (await checkbox.isVisible().catch(() => false)
        && await checkbox.isEnabled().catch(() => false)
        && !await checkbox.isChecked().catch(() => true)) return checkbox;
    }
  }
  return null;
}
