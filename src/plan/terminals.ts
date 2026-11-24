import type { Host } from '../host.js';
import { type OS, OS_LABEL, pathFor } from '../os.js';
import type { FileSpec, SpawnSpec } from './types.js';
import { appleQuote, cmdArg, shJoin, shQuote, wtEscape } from './quote.js';

/** One terminal to open: its tab title, folder, and the command the tab runs. */
export interface TabLaunch {
  name: string;
  cwd: string;
  argv: string[];
}

export interface AdapterContext {
  host: Host;
  workspace: string;
  runDir: string;
}

export interface Adapter {
  id: string;
  os: OS;
  label: string;
  /** Whether this adapter opens all terminals as tabs of one window. */
  tabs: boolean;
  detect(host: Host): boolean;
  plan(tabs: TabLaunch[], ctx: AdapterContext): { files: FileSpec[]; spawns: SpawnSpec[] };
}

const has = (cmd: string) => (host: Host) => host.which(cmd) !== null;

/** Typed into the user's login shell by Terminal.app / iTerm2, so its full environment is inherited. */
const typed = (t: TabLaunch) => `exec ${shJoin(t.argv)}`;

const windowsTerminal: Adapter = {
  id: 'wt',
  os: 'win',
  label: 'Windows Terminal',
  tabs: true,
  detect: has('wt'),
  plan(tabs) {
    const args = ['-w', 'new'];
    tabs.forEach((t, i) => {
      if (i > 0) args.push(';');
      args.push('new-tab', '--title', wtEscape(t.name), '-d', wtEscape(t.cwd), ...t.argv.map(wtEscape));
    });
    return { files: [], spawns: [{ command: 'wt.exe', args }] };
  },
};

const conhost: Adapter = {
  id: 'conhost',
  os: 'win',
  label: 'Windows console (one window per terminal)',
  tabs: false,
  detect: () => true,
  plan(tabs) {
    // `start` always opens a new console window; title is the first quoted argument.
    const spawns = tabs.map((t) => ({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', `"start "${t.name.replace(/"/g, '')}" /D ${cmdArg(t.cwd)} ${t.argv.map(cmdArg).join(' ')}"`],
      verbatim: true,
      hide: true,
    }));
    return { files: [], spawns };
  },
};

const terminalApp: Adapter = {
  id: 'terminal-app',
  os: 'mac',
  label: 'Terminal.app (one window per terminal)',
  tabs: false,
  detect: () => true,
  plan(tabs) {
    const lines = ['tell application "Terminal"', 'activate'];
    tabs.forEach((t, i) => {
      lines.push(`set t${i} to do script ${appleQuote(typed(t))}`, `set custom title of t${i} to ${appleQuote(t.name)}`);
    });
    lines.push('end tell');
    return { files: [], spawns: [{ command: 'osascript', args: lines.flatMap((l) => ['-e', l]), wait: true }] };
  },
};

const iterm: Adapter = {
  id: 'iterm',
  os: 'mac',
  label: 'iTerm2',
  tabs: true,
  detect: (host) => ['/Applications/iTerm.app', pathFor('mac').join(host.home, 'Applications/iTerm.app')].some((p) => host.exists(p)),
  plan(tabs) {
    const lines = ['tell application "iTerm"', 'activate', 'set w to (create window with default profile)'];
    tabs.forEach((t, i) => {
      if (i === 0) lines.push('tell current session of w');
      else lines.push('tell w', `set t${i} to (create tab with default profile)`, 'end tell', `tell current session of t${i}`);
      lines.push(`set name to ${appleQuote(t.name)}`, `write text ${appleQuote(typed(t))}`, 'end tell');
    });
    lines.push('end tell');
    return { files: [], spawns: [{ command: 'osascript', args: lines.flatMap((l) => ['-e', l]), wait: true }] };
  },
};

const gnomeTerminal: Adapter = {
  id: 'gnome-terminal',
  os: 'linux',
  label: 'GNOME Terminal',
  tabs: true,
  detect: has('gnome-terminal'),
  plan(tabs) {
    // Each client call returns once the server has opened the window/tab, so run them in order:
    // --tab then lands in the window the previous call opened.
    const spawns = tabs.map((t, i) => ({
      command: 'gnome-terminal',
      args: [i === 0 ? '--window' : '--tab', `--working-directory=${t.cwd}`, '--', ...t.argv],
      wait: true,
    }));
    return { files: [], spawns };
  },
};

const konsole: Adapter = {
  id: 'konsole',
  os: 'linux',
  label: 'Konsole',
  tabs: true,
  detect: has('konsole'),
  plan(tabs, ctx) {
    const P = pathFor(ctx.host.os);
    const path = P.join(ctx.runDir, 'konsole-tabs.txt');
    const clean = (s: string) => s.replace(/;;/g, ';').replace(/\n/g, ' ');
    const content = tabs.map((t) => `title: ${clean(t.name)};; workdir: ${clean(t.cwd)};; command: ${clean(shJoin(t.argv))}`).join('\n') + '\n';
    return { files: [{ path, content }], spawns: [{ command: 'konsole', args: ['--tabs-from-file', path] }] };
  },
};

const xfce: Adapter = {
  id: 'xfce4-terminal',
  os: 'linux',
  label: 'Xfce Terminal',
  tabs: true,
  detect: has('xfce4-terminal'),
  plan(tabs) {
    const args = tabs.flatMap((t, i) => [
      i === 0 ? '--window' : '--tab',
      `--title=${t.name}`,
      `--working-directory=${t.cwd}`,
      `--command=${shJoin(t.argv)}`,
    ]);
    return { files: [], spawns: [{ command: 'xfce4-terminal', args }] };
  },
};

const kitty: Adapter = {
  id: 'kitty',
  os: 'linux',
  label: 'kitty',
  tabs: true,
  detect: has('kitty'),
  plan(tabs, ctx) {
    const P = pathFor(ctx.host.os);
    const path = P.join(ctx.runDir, 'kitty-session.conf');
    const content =
      tabs
        .map((t) => [`new_tab ${t.name.replace(/\n/g, ' ')}`, `cd ${t.cwd}`, `launch --title ${shQuote(t.name)} ${t.argv.map(shQuote).join(' ')}`].join('\n'))
        .join('\n\n') + '\n';
    return { files: [{ path, content }], spawns: [{ command: 'kitty', args: ['--session', path] }] };
  },
};

const wezterm: Adapter = {
  id: 'wezterm',
  os: 'linux',
  label: 'WezTerm (one window per terminal)',
  tabs: false,
  detect: has('wezterm'),
  plan(tabs) {
    return { files: [], spawns: tabs.map((t) => ({ command: 'wezterm', args: ['start', '--cwd', t.cwd, '--', ...t.argv] })) };
  },
};

const alacritty: Adapter = {
  id: 'alacritty',
  os: 'linux',
  label: 'Alacritty (one window per terminal)',
  tabs: false,
  detect: has('alacritty'),
  plan(tabs) {
    return {
      files: [],
      spawns: tabs.map((t) => ({ command: 'alacritty', args: ['--title', t.name, '--working-directory', t.cwd, '-e', ...t.argv] })),
    };
  },
};

const xTerminalEmulator: Adapter = {
  id: 'x-terminal-emulator',
  os: 'linux',
  label: 'x-terminal-emulator (one window per terminal)',
  tabs: false,
  detect: has('x-terminal-emulator'),
  plan(tabs) {
    return { files: [], spawns: tabs.map((t) => ({ command: 'x-terminal-emulator', args: ['-e', ...t.argv], cwd: t.cwd })) };
  },
};

export const ADAPTERS: readonly Adapter[] = [
  windowsTerminal,
  conhost,
  iterm,
  terminalApp,
  gnomeTerminal,
  konsole,
  xfce,
  kitty,
  wezterm,
  alacritty,
  xTerminalEmulator,
];

export function adaptersFor(os: OS): Adapter[] {
  return ADAPTERS.filter((a) => a.os === os);
}

export type TerminalChoice =
  | { kind: 'adapter'; adapter: Adapter }
  | { kind: 'merged'; reason?: string }
  | { kind: 'error'; message: string };

function hasDisplay(host: Host): boolean {
  return !!(host.env.DISPLAY || host.env.WAYLAND_DISPLAY);
}

function isSsh(host: Host): boolean {
  return !!(host.env.SSH_CONNECTION || host.env.SSH_TTY);
}

/** Linux auto-detection order: $TERMINAL, the running desktop's own terminal, then the list order. */
function linuxOrder(host: Host): Adapter[] {
  const list = adaptersFor('linux');
  const preferred: string[] = [];
  const term = host.env.TERMINAL;
  if (term) preferred.push(pathFor('linux').basename(term.split(/\s+/)[0]!));
  const desktop = (host.env.XDG_CURRENT_DESKTOP ?? '').toUpperCase();
  if (desktop.includes('KDE')) preferred.push('konsole');
  if (desktop.includes('XFCE')) preferred.push('xfce4-terminal');
  if (desktop.includes('GNOME') || desktop.includes('UNITY') || desktop.includes('CINNAMON') || desktop.includes('BUDGIE')) preferred.push('gnome-terminal');
  const front = preferred.map((id) => list.find((a) => a.id === id)).filter((a): a is Adapter => !!a);
  return [...new Set([...front, ...list])];
}

export function chooseTerminal(host: Host, setting: string): TerminalChoice {
  if (setting === 'merged') return { kind: 'merged' };
  if (setting !== 'auto') {
    const adapter = ADAPTERS.find((a) => a.id === setting);
    if (!adapter) return { kind: 'error', message: `unknown terminal "${setting}"` };
    const available = ['auto', ...adaptersFor(host.os).map((a) => a.id), 'merged'];
    if (adapter.os !== host.os) {
      return { kind: 'error', message: `terminal "${setting}" is not available on ${OS_LABEL[host.os]}; options here: ${available.join(', ')}` };
    }
    if (!adapter.detect(host)) {
      return { kind: 'error', message: `terminal "${setting}" (${adapter.label}) was not found on this machine; options here: ${available.join(', ')}` };
    }
    return { kind: 'adapter', adapter };
  }
  if (isSsh(host)) return { kind: 'merged', reason: 'SSH session detected' };
  if (host.os === 'linux' && !hasDisplay(host)) return { kind: 'merged', reason: 'no graphical display (DISPLAY / WAYLAND_DISPLAY not set)' };
  const order = host.os === 'linux' ? linuxOrder(host) : adaptersFor(host.os);
  const found = order.find((a) => a.detect(host));
  if (found) return { kind: 'adapter', adapter: found };
  return { kind: 'merged', reason: 'no supported terminal emulator found' };
}
