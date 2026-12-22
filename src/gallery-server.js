import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readGalleryItems, renderGallery, galleryItemId } from './gallery.js';
import { createComparisons } from './comparison.js';
import { screenshotNamePattern } from './image-path.js';
import { readBookmarkHistory, promoteComparison, saveManualImage, MANUAL_IMAGE_LIMIT } from './gallery-history.js';
import { readRemovalReviews, decideRemoval, exportApproved } from './removal-review.js';
import { ingestResult, MAX_INGEST_BYTES } from './ingest.js';
import { saveCapturedImage, registerBookmark } from './manual-capture.js';
import { timingSafeEqual } from 'node:crypto';

const imageRoute = new RegExp(`^/screenshots/${screenshotNamePattern}$`);
const checkImageRoute = new RegExp(`^/checks/[a-f0-9]{64}/screenshots/${screenshotNamePattern}$`);
const MAX_CAPTURE_BODY = 24 * 1024 * 1024;

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(command, [url], { stdio: 'ignore', detached: true });
  child.on('error', () => console.error(`Could not open browser automatically. Open ${url}`));
  child.unref();
}

export async function startGalleryServer(outputDir = 'output', { port = 8765, open = true, profileName, cookieSource = 'firefox', executablePath, perma = false, ingestToken = process.env.FFOX_INGEST_TOKEN, captureToken = process.env.FFOX_CAPTURE_TOKEN ?? process.env.FFOX_INGEST_TOKEN } = {}) {
  outputDir = path.resolve(outputDir);
  if (ingestToken && Buffer.byteLength(ingestToken) < 32) throw new Error('FFOX_INGEST_TOKEN must contain at least 32 bytes.');
  if (captureToken && Buffer.byteLength(captureToken) < 32) throw new Error('FFOX_CAPTURE_TOKEN must contain at least 32 bytes.');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be an integer between 0 and 65535');
  await readGalleryItems(outputDir); // Fail early with a useful missing/invalid manifest error.
  const comparisons = createComparisons(outputDir, { profileName, cookieSource, executablePath, perma });
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, type, body) => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      const manual = pathname.match(/^\/api\/manual-image\/([a-f0-9]{64})$/);
      if (req.method === 'POST' && manual) {
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (req.headers.origin !== origin || req.headers['x-gallery-request'] !== 'manual-image') {
          send(403, 'text/plain', 'Invalid gallery request'); return;
        }
        if (req.headers['content-type'] !== 'image/png') {
          send(415, 'text/plain; charset=utf-8', 'Очаква се PNG изображение.'); return;
        }
        const chunks = []; let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > MANUAL_IMAGE_LIMIT) {
            res.setHeader('Connection', 'close');
            req.resume();
            send(413, 'text/plain; charset=utf-8', 'Изображението надхвърля 16 MiB.'); return;
          }
          chunks.push(chunk);
        }
        try {
          const saved = await saveManualImage(outputDir, manual[1], Buffer.concat(chunks, size));
          send(201, 'application/json', JSON.stringify(saved));
        } catch (error) {
          if (error.code === 'INVALID_IMAGE') send(400, 'text/plain; charset=utf-8', error.message);
          else if (error.code === 'ENOENT') send(404, 'text/plain; charset=utf-8', 'Bookmark-ът не е намерен или липсва архивен файл.');
          else {
            console.error(`Manual image not saved: ${error.message}`);
            send(409, 'text/plain; charset=utf-8', 'Снимката не е записана. Ако скенерът записва директно в архива, изчакай да приключи и опитай отново.');
          }
        }
        return;
      }
      if (pathname === '/api/manual-capture') {
        const origin = String(req.headers.origin ?? '');
        // The Firefox add-on sends a moz-extension:// origin. Web pages must not
        // reach this endpoint even if they somehow learned the token.
        const extensionRequest = !origin || origin.startsWith('moz-extension://');
        if (req.method === 'OPTIONS') {
          if (!extensionRequest) { send(403, 'text/plain', 'Forbidden'); return; }
          res.setHeader('Access-Control-Allow-Origin', origin || '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Capture-Token');
          res.setHeader('Access-Control-Max-Age', '600');
          res.setHeader('Vary', 'Origin');
          send(204, 'text/plain', ''); return;
        }
        if (req.method !== 'POST') { send(405, 'text/plain', 'Method not allowed'); return; }
        if (!captureToken) { send(503, 'text/plain', 'Capture API is disabled'); return; }
        if (!extensionRequest) { send(403, 'text/plain', 'Only Firefox extension requests are accepted'); return; }
        if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
        const received = Buffer.from(req.headers['x-capture-token'] ?? '');
        const expected = Buffer.from(captureToken);
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) { send(403, 'text/plain', 'Forbidden'); return; }
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) { send(415, 'text/plain', 'Expected application/json'); return; }
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_CAPTURE_BODY) {
            res.setHeader('Connection', 'close');
            req.resume();
            send(413, 'text/plain; charset=utf-8', 'Изображението е прекалено голямо.'); return;
          }
          chunks.push(chunk);
        }
        let payload;
        try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { send(400, 'text/plain; charset=utf-8', 'Невалиден JSON.'); return; }
        const base64 = payload?.pngBase64;
        if (typeof payload?.url !== 'string' || !payload.url || payload.url.length > 8192
            || (payload.bookmark != null && typeof payload.bookmark !== 'object')
            || typeof base64 !== 'string'
            || !/^(?:[A-Za-z0-9+\/]{4})*(?:[A-Za-z0-9+\/]{2}==|[A-Za-z0-9+\/]{3}=)?$/.test(base64)) {
          send(400, 'text/plain; charset=utf-8', 'Невалиден URL или изображение.'); return;
        }
        try {
          const saved = await saveCapturedImage(outputDir, payload.url, Buffer.from(base64, 'base64'), payload.bookmark ?? {});
          send(201, 'application/json; charset=utf-8', JSON.stringify(saved));
        } catch (error) {
          if (error.code === 'INVALID_IMAGE') send(400, 'text/plain; charset=utf-8', error.message);
          else if (error.code === 'ENOENT') send(404, 'text/plain; charset=utf-8', 'URL не е намерен в bookmarks. Няма GUID за създаване на запис.');
          else if (error.code === 'AMBIGUOUS') send(409, 'text/plain; charset=utf-8', error.message);
          else {
            console.error(`Capture not saved: ${error.message}`);
            send(409, 'text/plain; charset=utf-8', 'Снимката не е записана. Опитай отново след малко.');
          }
        }
        return;
      }
      if (pathname === '/api/register-bookmark') {
        const origin = String(req.headers.origin ?? '');
        const extensionRequest = !origin || origin.startsWith('moz-extension://');
        if (req.method === 'OPTIONS') {
          if (!extensionRequest) { send(403, 'text/plain', 'Forbidden'); return; }
          res.setHeader('Access-Control-Allow-Origin', origin || '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Capture-Token');
          res.setHeader('Access-Control-Max-Age', '600');
          res.setHeader('Vary', 'Origin');
          send(204, 'text/plain', ''); return;
        }
        if (req.method !== 'POST') { send(405, 'text/plain', 'Method not allowed'); return; }
        if (!captureToken) { send(503, 'text/plain', 'Capture API is disabled'); return; }
        if (!extensionRequest) { send(403, 'text/plain', 'Only Firefox extension requests are accepted'); return; }
        if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
        const received = Buffer.from(req.headers['x-capture-token'] ?? '');
        const expected = Buffer.from(captureToken);
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) { send(403, 'text/plain', 'Forbidden'); return; }
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) { send(415, 'text/plain', 'Expected application/json'); return; }
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 65536) { res.setHeader('Connection', 'close'); req.resume(); send(413, 'text/plain', 'Request too large'); return; }
        }
        let payload;
        try { payload = JSON.parse(body); }
        catch { send(400, 'text/plain; charset=utf-8', 'Невалиден JSON.'); return; }
        if (typeof payload?.url !== 'string' || !payload.url || payload.url.length > 8192
            || (payload.bookmark != null && typeof payload.bookmark !== 'object')) {
          send(400, 'text/plain; charset=utf-8', 'Невалиден URL или bookmark.'); return;
        }
        try {
          const saved = await registerBookmark(outputDir, payload.url, payload.bookmark ?? {});
          send(saved.created ? 201 : 200, 'application/json; charset=utf-8', JSON.stringify(saved));
        } catch (error) {
          if (error.code === 'ENOENT') send(404, 'text/plain; charset=utf-8', 'URL не е намерен и няма GUID за създаване.');
          else if (error.code === 'AMBIGUOUS') send(409, 'text/plain; charset=utf-8', error.message);
          else {
            console.error(`Bookmark not registered: ${error.message}`);
            send(409, 'text/plain; charset=utf-8', 'Записът не е създаден. Опитай отново след малко.');
          }
        }
        return;
      }
      if (req.method === 'POST' && pathname === '/api/ingest') {
        if (!ingestToken) { send(503, 'text/plain', 'Ingest API is disabled'); return; }
        const received = Buffer.from(req.headers['x-ingest-token'] ?? '');
        const expected = Buffer.from(ingestToken);
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) { send(403, 'text/plain', 'Forbidden'); return; }
        if (req.headers.origin || !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
          send(403, 'text/plain', 'Only authenticated local client requests are accepted'); return;
        }
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_INGEST_BYTES) { send(413, 'text/plain', 'Request too large'); return; }
          chunks.push(chunk);
        }
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const receipt = await ingestResult(outputDir, payload);
          send(200, 'application/json; charset=utf-8', JSON.stringify(receipt));
        } catch (error) {
          console.error(`Ingest failed: ${error.message}`);
          send(409, 'text/plain; charset=utf-8', 'Result was not committed; inspect service logs.');
        }
        return;
      }
      const check = pathname.match(/^\/api\/checks\/([a-f0-9]{64})$/);
      const history = pathname.match(/^\/api\/history\/([a-f0-9]{64})(?:\/([a-f0-9-]{36})\/save)?$/);
      const review = pathname.match(/^\/api\/removal-review\/([a-f0-9]{64})$/);
      if (req.method === 'POST' && review) {
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (req.headers.origin !== origin || req.headers['x-gallery-request'] !== 'review') {
          send(403, 'text/plain', 'Invalid gallery request'); return;
        }
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 4096) { send(413, 'text/plain', 'Request too large'); return; }
        }
        try {
          const { decision, checkedAt } = JSON.parse(body);
          send(200, 'application/json', JSON.stringify(await decideRemoval(outputDir, review[1], decision, checkedAt)));
        } catch {
          send(409, 'text/plain; charset=utf-8', 'Промяна не е записана. Обнови списъка и провери дали скенерът не работи.');
        }
        return;
      }
      if (req.method === 'POST' && history?.[2]) {
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (req.headers.origin !== origin || req.headers['x-gallery-request'] !== 'compare') {
          send(403, 'text/plain', 'Invalid gallery request'); return;
        }
        await promoteComparison(outputDir, history[1], history[2]);
        send(200, 'application/json', JSON.stringify({ saved: true })); return;
      }
      if (req.method === 'POST' && check) {
        const origin = `http://127.0.0.1:${server.address().port}`;
        if (req.headers.origin !== origin || req.headers['x-gallery-request'] !== 'compare') {
          send(403, 'text/plain', 'Invalid gallery request'); return;
        }
        const manifest = JSON.parse(await fs.readFile(path.join(outputDir, 'manifest.json'), 'utf8'));
        const bookmark = manifest.bookmarks.find(item => galleryItemId(item) === check[1]);
        if (!bookmark || !/^https?:\/\//i.test(bookmark.url)) { send(404, 'text/plain', 'Bookmark not found'); return; }
        send(202, 'application/json', JSON.stringify(comparisons.start(check[1], bookmark))); return;
      }
      if (!['GET', 'HEAD'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); send(405, 'text/plain', 'Method not allowed'); return; }
      if (history && !history[2]) { send(200, 'application/json', JSON.stringify(await readBookmarkHistory(outputDir, history[1]))); return; }
      if (pathname === '/api/removal-review') { send(200, 'application/json; charset=utf-8', JSON.stringify(await readRemovalReviews(outputDir))); return; }
      if (pathname === '/api/removal-export') { send(200, 'application/json; charset=utf-8', JSON.stringify(await exportApproved(outputDir))); return; }
      if (check) { send(200, 'application/json', JSON.stringify(await comparisons.get(check[1]))); return; }
      if (pathname === '/' || pathname === '/gallery.html') {
        send(200, 'text/html; charset=utf-8', await renderGallery(outputDir));
      } else if (pathname === '/api/bookmarks') {
        send(200, 'application/json; charset=utf-8', JSON.stringify(await readGalleryItems(outputDir)));
      } else if (imageRoute.test(pathname)) {
        send(200, 'image/png', await fs.readFile(path.join(outputDir, pathname.slice(1))));
      } else if (checkImageRoute.test(pathname)) {
        send(200, 'image/png', await fs.readFile(path.join(outputDir, pathname.slice(1))));
      } else if (pathname === '/favicon.ico') send(204, 'image/x-icon', '');
      else send(404, 'text/plain', 'Not found');
    } catch (error) {
      send(error.code === 'ENOENT' ? 404 : 503, 'text/plain; charset=utf-8', 'Gallery data is temporarily unavailable. Try again shortly.');
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const stop = () => {
    comparisons.stop();
    server.closeAllConnections();
    server.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.once('close', () => {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  });
  console.log(`Gallery: ${url}\nData: ${path.resolve(outputDir)}\nStop with Ctrl+C.`);
  if (open) openBrowser(url);
  return { server, url };
}
