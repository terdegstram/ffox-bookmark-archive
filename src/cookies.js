import path from 'node:path';
import Database from 'better-sqlite3';

// One read-only SELECT is a consistent SQLite snapshot, including committed WAL
// data. Copying only cookies.sqlite could lose recent cookies from the WAL.
export function readFirefoxCookies(profilePath, now = Date.now() / 1000) {
  let db;
  try {
    db = new Database(path.join(profilePath, 'cookies.sqlite'), {
      readonly: true, fileMustExist: true, timeout: 5000
    });
    const columns = new Set(db.pragma('table_info(moz_cookies)').map((item) => item.name));
    const optional = (name, fallback) => columns.has(name) ? name : `${fallback} AS ${name}`;
    const rows = db.prepare(`SELECT name, value, host, path, expiry, isSecure, isHttpOnly,
      ${optional('sameSite', '0')}, ${optional('originAttributes', "''")}
      FROM moz_cookies`).all();
    const cookies = [];
    const skipped = { expired: 0, isolated: 0, invalid: 0 };
    for (const row of rows) {
      // Do not merge containers or partitioned cookies into the default session.
      if (row.originAttributes) { skipped.isolated++; continue; }
      // Newer Firefox databases store expiry in milliseconds; older ones use
      // seconds. Playwright requires seconds (100 billion seconds is year 5138).
      const rawExpiry = Number(row.expiry);
      const expiry = rawExpiry > 100_000_000_000 ? rawExpiry / 1000 : rawExpiry;
      if (expiry > 0 && expiry <= now) { skipped.expired++; continue; }
      if (!row.host || !row.path?.startsWith('/') || !Number.isFinite(expiry) || expiry < 0) {
        skipped.invalid++;
        continue;
      }
      cookies.push({
        name: row.name, value: row.value, domain: row.host, path: row.path,
        expires: expiry === 0 ? -1 : expiry,
        secure: Boolean(row.isSecure), httpOnly: Boolean(row.isHttpOnly),
        // Firefox 0 = unspecified/None. Chromium requires Secure for None;
        // insecure unspecified cookies use its default Lax behavior.
        sameSite: row.sameSite === 2 ? 'Strict' : row.sameSite === 1 ? 'Lax'
          : row.isSecure ? 'None' : 'Lax'
      });
    }
    return { cookies, skipped };
  } catch (error) {
    throw new Error(`Cannot read Firefox cookies (${error.code ?? 'database error'}). Check the selected profile; if Firefox locks the database, close it and retry.`);
  } finally {
    db?.close();
  }
}

export async function importFirefoxCookies(context, profilePath) {
  const { cookies, skipped } = readFirefoxCookies(profilePath);
  let imported = 0;
  let rejected = 0;
  // A malformed cookie must not prevent importing all remaining cookies.
  // Browser errors can contain cookie values, so do not log their messages.
  for (const cookie of cookies) {
    try {
      await context.addCookies([cookie]);
      imported++;
    } catch {
      if (context.browser() && !context.browser().isConnected()) {
        throw new Error('Browser disconnected while importing Firefox cookies.');
      }
      rejected++;
    }
  }
  if (cookies.length && imported === 0) {
    throw new Error('The browser rejected all Firefox cookies; scan cancelled.');
  }
  return { imported, rejected, skipped };
}
