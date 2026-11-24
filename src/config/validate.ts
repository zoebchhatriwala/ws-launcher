import type { Host } from '../host.js';
import { OS_KEYS, pathFor } from '../os.js';
import { type Problem, suggest } from '../errors.js';
import { resolvePath } from './paths.js';
import {
  type Config,
  RESERVED_NAMES,
  type Settings,
  TERMINAL_IDS,
  type TerminalSpec,
  type UrlSpec,
  type Workspace,
} from './types.js';

const ROOT_KEYS = ['version', 'settings', 'workspaces'];
const SETTINGS_KEYS = ['root', 'editor', 'terminal', 'shell'];
const WORKSPACE_KEYS = ['description', 'open_with', 'editor', 'terminals', 'urls', 'explorer', 'apps'];
const EDITOR_ITEM_KEYS = ['path', 'open_with'];
const TERMINAL_KEYS = ['name', 'cwd', 'run', 'shell'];
const URL_KEYS = ['url', 'wait_for', 'timeout'];

export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const SKIP = Symbol('skip');
type Str = string | typeof SKIP | undefined;

class Validator {
  problems: Problem[] = [];
  constructor(readonly host: Host) {}

  err(at: string, message: string): void {
    this.problems.push({ at, message });
  }

  isObject(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  object(v: unknown, at: string): Record<string, unknown> | undefined {
    if (v === undefined || v === null) return undefined;
    if (!this.isObject(v)) {
      this.err(at, `expected a map of keys, got ${describe(v)}`);
      return undefined;
    }
    return v;
  }

  checkKeys(o: Record<string, unknown>, at: string, allowed: readonly string[]): void {
    for (const k of Object.keys(o)) {
      if (allowed.includes(k)) continue;
      const s = suggest(k, allowed);
      this.err(join(at, k), `unknown key "${k}"${s ? ` (did you mean "${s}"?)` : ''}. Valid keys: ${allowed.join(', ')}`);
    }
  }

  list(v: unknown, at: string): unknown[] {
    if (v === undefined || v === null) return [];
    if (Array.isArray(v)) return v;
    return [v]; // a single value is accepted as a one-item list
  }

  /**
   * A string, or a per-OS map {win, mac, linux, default}. Returns the value for the host OS,
   * SKIP if the map has no value for this OS, or undefined if absent/invalid.
   */
  str(v: unknown, at: string): Str {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (this.isObject(v)) {
      let bad = false;
      for (const [k, val] of Object.entries(v)) {
        if (!(OS_KEYS as readonly string[]).includes(k)) {
          const s = suggest(k, OS_KEYS);
          this.err(join(at, k), `unknown OS key "${k}"${s ? ` (did you mean "${s}"?)` : ''}. Per-OS values use: ${OS_KEYS.join(', ')}`);
          bad = true;
        } else if (val !== null && typeof val !== 'string') {
          this.err(join(at, k), `expected a string, got ${describe(val)}`);
          bad = true;
        }
      }
      if (bad) return undefined;
      const own = v[this.host.os];
      const chosen = own !== undefined ? own : v.default;
      return typeof chosen === 'string' ? chosen : SKIP;
    }
    this.err(at, `expected a string or a per-OS map, got ${describe(v)}`);
    return undefined;
  }

  path(v: unknown, at: string, root: string | undefined): string | typeof SKIP | undefined {
    const s = this.str(v, at);
    if (s === undefined || s === SKIP) return s;
    const r = resolvePath(s, this.host, root);
    if (!r.ok) {
      this.err(at, r.message);
      return undefined;
    }
    return r.path;
  }
}

function join(at: string, key: string | number): string {
  return typeof key === 'number' ? `${at}[${key}]` : at ? `${at}.${key}` : key;
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'a list';
  if (typeof v === 'object') return 'a map';
  return `${typeof v} ${JSON.stringify(v)}`;
}

export interface ValidationResult {
  config: Config;
  problems: Problem[];
}

/** Validate a parsed config and resolve it for host.os. Never throws; collects every problem. */
export function validateConfig(raw: unknown, host: Host, file: string): ValidationResult {
  const v = new Validator(host);
  const config: Config = {
    file,
    settings: { editor: 'code', terminal: 'auto' },
    workspaces: new Map(),
  };

  if (raw === null || raw === undefined) {
    v.err('', 'config file is empty');
    return { config, problems: v.problems };
  }
  const top = v.object(raw, '(top level)');
  if (!top) return { config, problems: v.problems };
  v.checkKeys(top, '', ROOT_KEYS);

  if (top.version !== undefined && top.version !== 1) {
    v.err('version', `unsupported config version ${JSON.stringify(top.version)}; this ws understands version 1`);
  }

  config.settings = validateSettings(v, top.settings);

  const wsRaw = top.workspaces;
  if (wsRaw === undefined || wsRaw === null) return { config, problems: v.problems };
  const wsMap = v.object(wsRaw, 'workspaces');
  if (!wsMap) return { config, problems: v.problems };

  for (const [name, body] of Object.entries(wsMap)) {
    const at = `workspaces.${name}`;
    if ((RESERVED_NAMES as readonly string[]).includes(name)) {
      v.err(at, `"${name}" is a ws command and cannot be a workspace name`);
      continue;
    }
    if (!NAME_PATTERN.test(name)) {
      v.err(at, `workspace names may only use letters, digits, ".", "_" and "-", and must start with a letter or digit`);
      continue;
    }
    config.workspaces.set(name, validateWorkspace(v, name, body, at, config.settings.root));
  }
  return { config, problems: v.problems };
}

function validateSettings(v: Validator, raw: unknown): Settings {
  const settings: Settings = { editor: 'code', terminal: 'auto' };
  const o = v.object(raw, 'settings');
  if (!o) return settings;
  v.checkKeys(o, 'settings', SETTINGS_KEYS);

  const root = v.str(o.root, 'settings.root');
  if (typeof root === 'string') {
    const r = resolvePath(root, v.host, undefined);
    if (!r.ok) v.err('settings.root', r.message.replace(/ \(use an absolute.*\)$/, '') + ' (settings.root must be absolute or start with ~)');
    else settings.root = r.path;
  }

  const editor = v.str(o.editor, 'settings.editor');
  if (typeof editor === 'string' && editor.trim()) settings.editor = editor.trim();

  const terminal = v.str(o.terminal, 'settings.terminal');
  if (typeof terminal === 'string') {
    if (!(TERMINAL_IDS as readonly string[]).includes(terminal)) {
      const s = suggest(terminal, TERMINAL_IDS);
      v.err('settings.terminal', `unknown terminal "${terminal}"${s ? ` (did you mean "${s}"?)` : ''}. Options: ${TERMINAL_IDS.join(', ')}`);
    } else settings.terminal = terminal;
  }

  const shell = v.str(o.shell, 'settings.shell');
  if (typeof shell === 'string' && shell.trim()) settings.shell = shell.trim();
  return settings;
}

function validateWorkspace(v: Validator, name: string, raw: unknown, at: string, root: string | undefined): Workspace {
  const ws: Workspace = {
    name,
    editor: [],
    terminals: [],
    urls: [],
    explorer: [],
    apps: [],
    skipped: [],
    folders: [],
  };
  if (raw === null || raw === undefined) return ws;
  const o = v.object(raw, at);
  if (!o) return ws;
  v.checkKeys(o, at, WORKSPACE_KEYS);

  if (o.description !== undefined) {
    if (typeof o.description === 'string') ws.description = o.description;
    else v.err(`${at}.description`, `expected a string, got ${describe(o.description)}`);
  }

  const openWith = v.str(o.open_with, `${at}.open_with`);
  if (typeof openWith === 'string' && openWith.trim()) ws.openWith = openWith.trim();

  // editor entries: a path, or { path, open_with } to use a different editor for that folder.
  v.list(o.editor, `${at}.editor`).forEach((item, i) => {
    const iat = `${at}.editor[${i}]`;
    let pathRaw: unknown = item;
    let withRaw: unknown;
    if (v.isObject(item) && 'path' in item) {
      v.checkKeys(item, iat, EDITOR_ITEM_KEYS);
      pathRaw = item.path;
      withRaw = item.open_with;
    }
    const p = v.path(pathRaw, v.isObject(item) && 'path' in item ? `${iat}.path` : iat, root);
    const w = v.str(withRaw, `${iat}.open_with`);
    if (p === SKIP) ws.skipped.push(`editor[${i}]: no value for this OS`);
    else if (p) {
      ws.editor.push(typeof w === 'string' && w.trim() ? { path: p, openWith: w.trim() } : { path: p });
      ws.folders.push({ at: iat, path: p });
    }
  });

  v.list(o.explorer, `${at}.explorer`).forEach((item, i) => {
    const iat = `${at}.explorer[${i}]`;
    const p = v.path(item, iat, root);
    if (p === SKIP) ws.skipped.push(`explorer[${i}]: no value for this OS`);
    else if (p) {
      ws.explorer.push(p);
      ws.folders.push({ at: iat, path: p });
    }
  });

  const P = pathFor(v.host.os);
  const explicitNames = new Set<string>();
  v.list(o.terminals, `${at}.terminals`).forEach((item, i) => {
    const tat = `${at}.terminals[${i}]`;
    const t = v.object(item, tat);
    if (!t) {
      if (item === null) v.err(tat, 'empty terminal entry');
      return;
    }
    v.checkKeys(t, tat, TERMINAL_KEYS);
    if (t.cwd === undefined) {
      v.err(tat, 'terminal needs a "cwd" (the folder it opens in)');
      return;
    }
    const cwd = v.path(t.cwd, `${tat}.cwd`, root);
    let tname: string | undefined;
    if (t.name !== undefined) {
      if (typeof t.name !== 'string' || !t.name.trim()) v.err(`${tat}.name`, 'expected a non-empty string');
      else if (explicitNames.has(t.name.trim())) v.err(`${tat}.name`, `duplicate terminal name "${t.name}"`);
      else {
        tname = t.name.trim();
        explicitNames.add(tname);
      }
    }
    const run = v.str(t.run, `${tat}.run`);
    const shell = v.str(t.shell, `${tat}.shell`);
    if (cwd === SKIP) {
      ws.skipped.push(`terminal ${tname ?? i}: no cwd for this OS`);
      return;
    }
    if (!cwd) return;
    ws.folders.push({ at: `${tat}.cwd`, path: cwd });
    const spec: TerminalSpec = { name: tname ?? '', cwd };
    if (run === SKIP) ws.skipped.push(`terminal ${tname ?? P.basename(cwd)}: no run command for this OS, opening a plain shell`);
    else if (typeof run === 'string' && run.trim()) spec.run = run.replace(/\s+$/, '');
    if (typeof shell === 'string' && shell.trim()) spec.shell = shell.trim();
    ws.terminals.push(spec);
  });
  // Unnamed terminals take the folder name, made unique.
  const used = new Set(ws.terminals.map((t) => t.name).filter(Boolean));
  for (const t of ws.terminals) {
    if (t.name) continue;
    const base = P.basename(t.cwd) || 'shell';
    let n = base;
    for (let k = 2; used.has(n); k++) n = `${base}-${k}`;
    t.name = n;
    used.add(n);
  }

  v.list(o.urls, `${at}.urls`).forEach((item, i) => {
    const uat = `${at}.urls[${i}]`;
    const spec = validateUrl(v, item, uat);
    if (spec === SKIP) ws.skipped.push(`urls[${i}]: no value for this OS`);
    else if (spec) ws.urls.push(spec);
  });

  v.list(o.apps, `${at}.apps`).forEach((item, i) => {
    const aat = `${at}.apps[${i}]`;
    const s = v.str(item, aat);
    if (s === SKIP) ws.skipped.push(`apps[${i}]: no command for this OS`);
    else if (typeof s === 'string' && s.trim()) ws.apps.push(s.trim());
    else if (s !== undefined) v.err(aat, 'empty command');
  });

  return ws;
}

function validateUrl(v: Validator, item: unknown, at: string): UrlSpec | typeof SKIP | undefined {
  let urlRaw: unknown = item;
  let waitRaw: unknown;
  let timeoutRaw: unknown;
  if (v.isObject(item) && 'url' in item) {
    v.checkKeys(item, at, URL_KEYS);
    urlRaw = item.url;
    waitRaw = item.wait_for;
    timeoutRaw = item.timeout;
  } else if (v.isObject(item) && !Object.keys(item).some((k) => (OS_KEYS as readonly string[]).includes(k))) {
    v.checkKeys(item, at, URL_KEYS);
    v.err(at, 'url entry needs a "url" key');
    return undefined;
  }
  const url = v.str(urlRaw, v.isObject(item) && 'url' in item ? `${at}.url` : at);
  if (url === SKIP || url === undefined) return url;
  // "localhost:3000" looks like scheme "localhost:", so require "://" (or a known opaque scheme).
  if (!/^[a-z][a-z0-9+.-]*:\/\/\S|^(mailto|tel|about|data):/i.test(url.trim())) {
    v.err(at, `"${url}" is not a full URL; include the scheme, e.g. http://${url.trim()}`);
    return undefined;
  }
  const spec: UrlSpec = { url: url.trim() };

  let timeoutSec = 60;
  if (timeoutRaw !== undefined) {
    if (typeof timeoutRaw !== 'number' || !(timeoutRaw > 0)) v.err(`${at}.timeout`, 'expected a number of seconds greater than 0');
    else timeoutSec = timeoutRaw;
  }
  if (waitRaw !== undefined && waitRaw !== null) {
    const parsed = parseHostPort(String(waitRaw));
    if (!parsed) v.err(`${at}.wait_for`, `expected host:port or a port number, got ${JSON.stringify(waitRaw)}`);
    else spec.waitFor = { ...parsed, timeoutSec };
  } else if (timeoutRaw !== undefined) {
    v.err(`${at}.timeout`, 'timeout only applies together with wait_for');
  }
  return spec;
}

export function parseHostPort(s: string): { host: string; port: number } | undefined {
  const t = s.trim();
  let host = 'localhost';
  let portStr = t;
  const m6 = /^\[([^\]]+)\]:(\d+)$/.exec(t);
  if (m6) {
    host = m6[1]!;
    portStr = m6[2]!;
  } else if (t.includes(':')) {
    const idx = t.lastIndexOf(':');
    host = t.slice(0, idx) || 'localhost';
    portStr = t.slice(idx + 1);
  }
  if (!/^\d+$/.test(portStr)) return undefined;
  const port = Number(portStr);
  if (port < 1 || port > 65535) return undefined;
  return { host, port };
}

/** Check workspace folders, optionally restricted to the paths selected for this launch. */
export function checkFolders(ws: Workspace, host: Host, paths?: ReadonlySet<string>): Problem[] {
  const problems: Problem[] = [];
  for (const f of ws.folders) {
    if (paths && !paths.has(f.path)) continue;
    if (!host.exists(f.path)) problems.push({ at: f.at, message: `folder does not exist: ${f.path}` });
    else if (!host.isDir(f.path)) problems.push({ at: f.at, message: `not a folder: ${f.path}` });
  }
  return problems;
}

export type MatchResult = { ok: true; name: string } | { ok: false; message: string };

/** Exact name, then case-insensitive name, then unique prefix. */
export function matchWorkspace(names: string[], query: string): MatchResult {
  if (names.includes(query)) return { ok: true, name: query };
  const q = query.toLowerCase();
  const ci = names.filter((n) => n.toLowerCase() === q);
  if (ci.length === 1) return { ok: true, name: ci[0]! };
  const pre = names.filter((n) => n.toLowerCase().startsWith(q));
  if (pre.length === 1) return { ok: true, name: pre[0]! };
  if (pre.length > 1) return { ok: false, message: `"${query}" matches several workspaces: ${pre.join(', ')}` };
  const s = suggest(query, names);
  return {
    ok: false,
    message: `no workspace named "${query}"${s ? ` (did you mean "${s}"?)` : ''}${names.length ? `. Available: ${names.join(', ')}` : '. The config has no workspaces yet; add one with "ws add"'}`,
  };
}
