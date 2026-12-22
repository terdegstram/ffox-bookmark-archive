import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';

test('portable scanner captures a local fixture into an explicitly shared archive', async () => {
  const executable = path.resolve('dist/bookmark-tools-portable/scanner.exe');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scanner portable test '));
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<title>Fixture product</title><main><h1>Local fixture product</h1></main>');
  });
  site.listen(0, '127.0.0.1'); await once(site, 'listening');
  try {
    const url = `http://127.0.0.1:${site.address().port}/product`;
    const child = spawn(executable, ['--url', url, '--cookies-from-browser', 'none',
      '--out', dir, '--delay', '0', '--ready-wait', '10000'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, output);
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.bookmarks[0].status, 'success', output);
    assert.equal(manifest.bookmarks[0].url, url);
    assert.ok((await fs.stat(path.join(dir, manifest.bookmarks[0].screenshot))).size > 0);
  } finally {
    site.closeAllConnections(); await new Promise(resolve => site.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
