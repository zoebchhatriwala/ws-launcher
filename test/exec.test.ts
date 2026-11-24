import assert from 'node:assert/strict';
import net from 'node:net';
import { describe, it } from 'node:test';
import { startMerged } from '../src/exec/merged.js';
import { waitForPort } from '../src/exec/wait.js';
import { realHost } from '../src/host.js';
import { mergedLauncher, resolveShell } from '../src/plan/scripts.js';
import { tempDir } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';

const node = process.execPath;
const isWindows = process.platform === 'win32';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('merged mode (real processes on this OS)', () => {
  it('prefixes each line with the terminal name', async () => {
    const lines: string[] = [];
    const h = startMerged(
      [
        { name: 'one', spawn: { command: node, args: ['-e', 'console.log("hello"); console.error("oops")'] } },
        { name: 'second', spawn: { command: node, args: ['-e', 'console.log("a\\nb")'] } },
      ],
      { write: (l) => lines.push(l.replace(/\x1b\[[0-9;]*m/g, '')) },
    );
    await h.done;
    assert.ok(lines.includes('[one]    hello'), lines.join('\n'));
    assert.ok(lines.includes('[one]    oops'));
    assert.ok(lines.includes('[second] a'));
    assert.ok(lines.includes('[second] b'));
    assert.ok(lines.some((l) => l.startsWith('[one]') && l.includes('exited with code 0')));
  });

  it('stop() kills children and their children', async () => {
    // The child starts a grandchild and prints its pid; both must be gone after stop().
    const script = `
      const { spawn } = require('child_process');
      const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      console.log('grandchild ' + g.pid);
      setInterval(() => {}, 1000);`;
    const lines: string[] = [];
    const h = startMerged([{ name: 'srv', spawn: { command: node, args: ['-e', script] } }], { write: (l) => lines.push(l) });
    const deadline = Date.now() + 10000;
    let gpid = 0;
    while (!gpid && Date.now() < deadline) {
      const m = lines.join('\n').match(/grandchild (\d+)/);
      if (m) gpid = Number(m[1]);
      else await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(gpid > 0, 'grandchild started');
    assert.ok(alive(gpid));
    await h.stop();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(alive(gpid), false, 'grandchild still running after stop()');
  });

  it('runs a command with quotes, ;, && and | exactly as written', async () => {
    const host = realHost();
    const dir = tempDir('merged');
    const shell = isWindows ? resolveShell(undefined, { editor: 'code', terminal: 'auto', shell: 'powershell' }, host) : { kind: 'posix' as const, path: '/bin/sh', flavor: 'other' as const };
    assert.ok(!('message' in shell));
    const run = isWindows
      ? `Write-Output 'a "b" c;d && e | f'; Write-Output ok2`
      : `printf '%s\\n' 'a "b" c;d && e | f' && echo ok2 | cat`;
    const m = mergedLauncher({ ws: 't', term: { name: 'x', cwd: dir, run }, shell, runDir: path.join(dir, 'run'), stem: 'x', host })!;
    for (const f of m.files) {
      fs.mkdirSync(path.dirname(f.path), { recursive: true });
      fs.writeFileSync(f.path, (f.bom ? '﻿' : '') + f.content);
    }
    const lines: string[] = [];
    await startMerged([{ name: 'x', spawn: m.spawn }], { write: (l) => lines.push(l.replace(/\x1b\[[0-9;]*m/g, '')) }).done;
    assert.ok(lines.includes('[x] a "b" c;d && e | f'), lines.join('\n'));
    assert.ok(lines.includes('[x] ok2'), lines.join('\n'));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('wait_for', () => {
  it('resolves once the port opens, false on timeout', async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    assert.equal(await waitForPort('127.0.0.1', port, 2000), true);
    server.close();
    await new Promise((r) => setTimeout(r, 100));
    const t = Date.now();
    assert.equal(await waitForPort('127.0.0.1', port, 700), false);
    assert.ok(Date.now() - t < 3000);
  });
});
