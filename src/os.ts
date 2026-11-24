import path from 'node:path';

export type OS = 'win' | 'mac' | 'linux';

export const OS_KEYS = ['win', 'mac', 'linux', 'default'] as const;

export const OS_LABEL: Record<OS, string> = { win: 'Windows', mac: 'macOS', linux: 'Linux' };

export function osFromPlatform(p: NodeJS.Platform): OS {
  if (p === 'win32') return 'win';
  if (p === 'darwin') return 'mac';
  return 'linux';
}

/** Path functions for the target OS, so planning is identical whichever OS runs it. */
export function pathFor(os: OS): path.PlatformPath {
  return os === 'win' ? path.win32 : path.posix;
}
