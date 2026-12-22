import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('portable launcher serves a fixture from another working directory', async () => {
  const executable = path.resolve('dist/gallery-service-portable/gallery.exe');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery portable fixture '));
  let child;
  try {
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ bookmarks: [] }));
    child = spawn(executable, ['--service', '--out', dir, '--port', '0'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    const url = await new Promise((resolve, reject) => {
      let output = '', errors = '';
      const timer = setTimeout(() => reject(new Error(`Startup timeout: ${errors}`)), 15000);
      child.stdout.on('data', part => {
        output += part;
        const match = output.match(/Gallery: (http:\/\/127\.0\.0\.1:\d+\/)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.stderr.on('data', part => { errors += part; });
      child.once('error', reject);
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Exited: ${code}: ${errors}`)); });
    });
    assert.deepEqual(await (await fetch(`${url}api/bookmarks`)).json(), []);
  } finally {
    // On Windows terminate the process tree, not just the launcher.
    if (child && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      await once(killer, 'exit'); await exit;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
