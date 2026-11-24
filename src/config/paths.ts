import type { Host } from '../host.js';
import { pathFor } from '../os.js';

export type PathResult = { ok: true; path: string } | { ok: false; message: string };

/**
 * Expand ~, $VAR, ${VAR} and %VAR%, normalise separators for the host OS,
 * and resolve relative paths against `root`.
 */
export function resolvePath(raw: string, host: Host, root: string | undefined): PathResult {
  const P = pathFor(host.os);
  let s = raw.trim();
  if (!s) return { ok: false, message: 'path is empty' };

  const missing: string[] = [];
  const lookup = (name: string): string => {
    const v = host.env[name];
    if (v === undefined) {
      missing.push(name);
      return '';
    }
    return v;
  };
  s = s
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n: string) => lookup(n))
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, n: string) => lookup(n))
    .replace(/%([A-Za-z_][A-Za-z0-9_()]*)%/g, (_, n: string) => lookup(n));
  if (missing.length) {
    return { ok: false, message: `environment variable ${missing.map((m) => `"${m}"`).join(', ')} is not set` };
  }

  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = host.home + s.slice(1);

  s = host.os === 'win' ? s.replace(/\//g, '\\') : s.replace(/\\/g, '/');

  if (!P.isAbsolute(s)) {
    if (!root) {
      return {
        ok: false,
        message: `"${raw}" is a relative path but settings.root is not set (use an absolute path, a ~/ path, or set settings.root)`,
      };
    }
    s = P.join(root, s);
  }
  s = P.normalize(s);
  // Drop a trailing separator, except on a root such as "/" or "C:\".
  if (s.length > 1 && /[\\/]$/.test(s) && P.dirname(s) !== s) s = s.slice(0, -1);
  return { ok: true, path: s };
}

/** Path as it should be written into config.yaml: relative to root, or ~/..., with forward slashes. */
export function displayPathForConfig(abs: string, host: Host, root: string | undefined): string {
  const P = pathFor(host.os);
  const norm = (p: string) => (host.os === 'win' ? p.toLowerCase() : p);
  const within = (base: string) => {
    const rel = P.relative(base, abs);
    return rel && !rel.startsWith('..') && !P.isAbsolute(rel) ? rel : rel === '' ? '.' : undefined;
  };
  if (root && norm(abs).startsWith(norm(root))) {
    const rel = within(root);
    if (rel) return rel.replace(/\\/g, '/');
  }
  if (norm(abs).startsWith(norm(host.home))) {
    const rel = within(host.home);
    if (rel) return rel === '.' ? '~' : '~/' + rel.replace(/\\/g, '/');
  }
  return abs.replace(/\\/g, '/');
}
