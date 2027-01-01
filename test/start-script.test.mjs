// Runs start-fleet-controller.cmd for real, on a spare port and with no fleet-api behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'start-fleet-controller.cmd';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const skip = process.platform !== 'win32' && 'the script is for Windows';

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const start = (folder, port) => new Promise((resolve) => {
  const env = {
    ...process.env,
    FLEET_CONTROLLER_PORT: String(port),
    FLEET_CONTROLLER_READONLY: '1',
    FLEET_CONTROLLER_NOTIFY: 'off',
    FLEET_API_URL: 'http://127.0.0.1:9',
  };
  execFile('cmd.exe', ['/d', '/c', `.\\${NAME}`], { cwd: folder, env, timeout: 60_000, windowsHide: true },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout: stdout + stderr }));
});

test('the start script starts the page once, by its full path, and refuses a port in use', { skip }, async () => {
  const port = await freePort();
  let pid;
  try {
    const first = await start(ROOT, port);
    const second = await start(ROOT, port);
    pid = Number(/PID (\d+)/.exec(second.stdout)?.[1]);

    assert.equal(first.code, 0, first.stdout);
    assert.match(first.stdout, new RegExp(`is running: http://127\\.0\\.0\\.1:${port}`));
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);

    assert.equal(second.code, 0, second.stdout);
    assert.match(second.stdout, new RegExp(`Port ${port} is already in use \\(PID \\d+\\)\\. Nothing was started\\.`));

    const command = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8' });
    assert.ok(command.toLowerCase().includes(join(ROOT, 'server.mjs').toLowerCase()), command);
  } finally {
    if (pid) process.kill(pid);
  }
});

test('the start script says so and exits 1 when the page does not come up', { skip }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'fc-start-'));
  try {
    copyFileSync(join(ROOT, NAME), join(folder, NAME));
    const port = await freePort();
    const result = await start(folder, port);
    assert.equal(result.code, 1, result.stdout);
    assert.match(result.stdout, new RegExp(`did not start on port ${port}`));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the README names the start script', () => {
  assert.ok(readFileSync(join(ROOT, 'README.md'), 'utf8').includes(NAME));
});
