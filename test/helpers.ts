import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Host } from '../src/host.js';
import { type OS, pathFor } from '../src/os.js';

export interface FakeHostOptions {
  /** Commands that `which` finds. */
  commands?: string[];
  env?: Record<string, string | undefined>;
  /** Paths that do not exist (everything else does). */
  missing?: string[];
  /** Paths that exist as files rather than folders. */
  files?: string[];
}

export const HOME: Record<OS, string> = { win: 'C:\\Users\\dev', mac: '/Users/dev', linux: '/home/dev' };

/** A deterministic Host for any OS, so plans for all platforms can be tested on one machine. */
export function fakeHost(os: OS, opts: FakeHostOptions = {}): Host {
  const P = pathFor(os);
  const commands = new Set(opts.commands ?? []);
  const defaults: Record<OS, Record<string, string>> = {
    win: { PATH: 'C:\\bin', PATHEXT: '.EXE;.CMD' },
    mac: { PATH: '/usr/local/bin:/usr/bin:/bin', SHELL: '/bin/zsh' },
    linux: { PATH: '/usr/bin:/bin', SHELL: '/bin/bash', DISPLAY: ':0' },
  };
  const env = { ...defaults[os], ...opts.env };
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k];
  const missing = new Set(opts.missing ?? []);
  const files = new Set(opts.files ?? []);
  return {
    os,
    home: HOME[os],
    cwd: HOME[os],
    env,
    which(cmd) {
      if (cmd.includes('/') || (os === 'win' && cmd.includes('\\'))) return missing.has(cmd) ? null : cmd;
      const base = os === 'win' ? cmd.replace(/\.(exe|cmd)$/i, '') : cmd;
      if (!commands.has(base)) return null;
      if (os === 'win') return P.join('C:\\bin', base + (base === 'code' || base === 'cursor' ? '.cmd' : '.exe'));
      return P.join(base === 'code' ? '/usr/local/bin' : '/usr/bin', base);
    },
    exists: (p) => !missing.has(p),
    isDir: (p) => !missing.has(p) && !files.has(p),
    nodePath: os === 'win' ? 'C:\\Program Files\\nodejs\\node.exe' : '/usr/local/bin/node',
    entryPath: os === 'win' ? 'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\ws-launcher\\dist\\cli.js' : '/usr/local/lib/node_modules/ws-launcher/dist/cli.js',
  };
}

const SNAP_DIR = path.join(process.cwd(), 'test', '__snapshots__');

/**
 * Compare a value with test/__snapshots__/<name>.json.
 * A missing snapshot is written (and fails under CI). UPDATE_SNAPSHOTS=1 rewrites them all.
 */
export function matchSnapshot(name: string, value: unknown): void {
  const file = path.join(SNAP_DIR, `${name}.json`);
  const json = JSON.stringify(value, null, 2) + '\n';
  if (process.env.UPDATE_SNAPSHOTS || !fs.existsSync(file)) {
    if (process.env.CI && !process.env.UPDATE_SNAPSHOTS) assert.fail(`snapshot ${name} is missing; run the tests locally and commit it`);
    fs.mkdirSync(SNAP_DIR, { recursive: true });
    fs.writeFileSync(file, json);
    return;
  }
  assert.deepEqual(JSON.parse(json), JSON.parse(fs.readFileSync(file, 'utf8')), `snapshot ${name} differs (UPDATE_SNAPSHOTS=1 to accept)`);
}

export function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `ws-${prefix}-`));
}
