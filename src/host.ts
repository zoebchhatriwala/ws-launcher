import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type OS, osFromPlatform, pathFor } from './os.js';

/**
 * Everything the config and planner layers need to know about the machine.
 * Injected so that plans for every OS can be produced and tested on any OS.
 */
export interface Host {
  os: OS;
  home: string;
  cwd: string;
  env: Record<string, string | undefined>;
  /** Full path of an executable found on PATH (or the path itself if it is one), else null. */
  which(cmd: string): string | null;
  exists(p: string): boolean;
  isDir(p: string): boolean;
  /** Absolute path of the running Node binary. */
  nodePath: string;
  /** Absolute path of the ws entry script. */
  entryPath: string;
}

function fileExists(p: string): boolean {
  try {
    return !fs.statSync(p).isDirectory();
  } catch {
    // App execution aliases (e.g. WindowsApps\wt.exe) can fail stat but still exist.
    try {
      fs.accessSync(p);
      return true;
    } catch {
      return false;
    }
  }
}

export function whichIn(
  cmd: string,
  env: Record<string, string | undefined>,
  osName: OS,
  isFile: (p: string) => boolean,
): string | null {
  const P = pathFor(osName);
  const exts =
    osName === 'win' && !P.extname(cmd)
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase())
      : [''];
  const hasDir = cmd.includes('/') || (osName === 'win' && cmd.includes('\\'));
  if (hasDir) {
    for (const ext of exts) if (isFile(cmd + ext)) return cmd + ext;
    return null;
  }
  const pathVar = env.PATH ?? env.Path ?? '';
  const dirs = pathVar.split(osName === 'win' ? ';' : ':').filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = P.join(dir.replace(/^"(.*)"$/, '$1'), cmd + ext);
      if (isFile(full)) return full;
    }
  }
  return null;
}

let cached: Host | undefined;

export function realHost(): Host {
  if (cached) return cached;
  const osName = osFromPlatform(process.platform);
  const isFile =
    osName === 'win'
      ? fileExists
      : (p: string) => {
          if (!fileExists(p)) return false;
          try {
            fs.accessSync(p, fs.constants.X_OK);
            return true;
          } catch {
            return false;
          }
        };
  const here = path.dirname(fileURLToPath(import.meta.url));
  cached = {
    os: osName,
    home: os.homedir(),
    cwd: process.cwd(),
    env: process.env,
    which: (cmd) => whichIn(cmd, process.env, osName, isFile),
    exists: (p) => fs.existsSync(p),
    isDir: (p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    },
    nodePath: process.execPath,
    entryPath: path.join(here, 'cli.js'),
  };
  return cached;
}
