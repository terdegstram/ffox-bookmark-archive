import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('new portable scanner delivers a local fixture to new portable gallery', async () => {
  const root = path.resolve('dist/bookmark-tools-api-v1');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-package-api-'));
  const archive = path.join(temp, 'archive'), work = path.join(temp, 'scanner');
  const token = 'fixture-token-0123456789-0123456789';
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Fixture</title><main><h1>Local fixture</h1></main>');
  });
  site.listen(0, '127.0.0.1'); await once(site, 'listening');
  let gallery;
  try {
    await fs.mkdir(archive);
    await fs.writeFile(path.join(archive, 'manifest.json'), JSON.stringify({ bookmarks: [] }));
    const env = { ...process.env, FFOX_INGEST_TOKEN: token };
    gallery = spawn(path.join(root, 'gallery.exe'), ['--service', '--out', archive, '--port', '0'], { env, cwd: temp, stdio: ['ignore','pipe','pipe'] });
    const url = await new Promise((resolve, reject) => {
      let out = '', err = '';
      const timer = setTimeout(() => reject(new Error('Gallery timeout ' + err)), 15000);
      gallery.stdout.on('data', part => { out += part; const m = out.match(/Gallery: (http:\/\/127\.0\.0\.1:\d+\/)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
      gallery.stderr.on('data', part => { err += part; });
      gallery.once('exit', code => { clearTimeout(timer); reject(new Error(`Gallery exited ${code}: ${err}`)); });
    });
    const scan = spawn(path.join(root, 'scanner.exe'), [
      '--url', `http://127.0.0.1:${site.address().port}/`, '--cookies-from-browser', 'none',
      '--api-url', url, '--out', work, '--ready-wait', '10000'
    ], { env, cwd: temp, stdio: ['ignore','pipe','pipe'] });
    let log = ''; scan.stdout.on('data', p => { log += p; }); scan.stderr.on('data', p => { log += p; });
    const [code] = await once(scan, 'exit');
    assert.equal(code, 0, log);
    assert.match(log, /DELIVERED/);
    const data = JSON.parse(await fs.readFile(path.join(archive, 'manifest.json')));
    assert.equal(data.bookmarks.length, 1);
    assert.equal(data.bookmarks[0].status, 'success');
    assert.equal((await fetch(url + data.bookmarks[0].screenshot)).status, 200);
    assert.deepEqual(await fs.readdir(path.join(work, '.scanner-outbox')), []);
  } finally {
    if (gallery && gallery.exitCode === null && gallery.signalCode === null) {
      const done = once(gallery, 'exit');
      const kill = spawn('taskkill.exe', ['/PID', String(gallery.pid), '/T', '/F'], { stdio: 'ignore' });
      await once(kill, 'exit'); await done;
    }
    site.closeAllConnections(); await new Promise(resolve => site.close(resolve));
    await fs.rm(temp, { recursive: true, force: true });
  }
});
