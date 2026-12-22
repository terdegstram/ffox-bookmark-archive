import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

test('service mode starts from another directory, serves loopback, stops on signal', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ffox-service-'));
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  let child;
  try {
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [] }));
    child = spawn(process.execPath, [cli, 'gallery', '--service', '--out', dir, '--port', '0'],
      { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    const url = await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('Service startup timed out')), 15000);
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/Gallery: (http:\/\/127\.0\.0\.1:\d+\/)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.once('error', reject);
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Exited before startup: ${code}`)); });
    });
    assert.equal((await fetch(url)).status, 200);
    assert.deepEqual(await (await fetch(`${url}api/bookmarks`)).json(), []);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit'); child.kill('SIGTERM'); await ended;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
