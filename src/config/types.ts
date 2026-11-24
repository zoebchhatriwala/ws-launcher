/** Resolved, validated config for one OS. All paths are absolute. */

export interface Settings {
  root?: string;
  /** Command line that opens a folder, e.g. "code" or "idea". */
  editor: string;
  /** "auto", "merged", or a terminal adapter id. */
  terminal: string;
  shell?: string;
}

export interface TerminalSpec {
  name: string;
  cwd: string;
  run?: string;
  shell?: string;
}

export interface UrlSpec {
  url: string;
  waitFor?: { host: string; port: number; timeoutSec: number };
}

export interface Workspace {
  name: string;
  description?: string;
  /** Editor command for this workspace's folders, overriding settings.editor. */
  openWith?: string;
  /** Folders to open; openWith overrides the editor for that one folder. */
  editor: { path: string; openWith?: string }[];
  terminals: TerminalSpec[];
  urls: UrlSpec[];
  explorer: string[];
  apps: string[];
  /** Items with no value for the current OS, reported by --dry-run. */
  skipped: string[];
  /** Every folder the workspace refers to, with its config location, for existence checks. */
  folders: { at: string; path: string }[];
}

export interface Config {
  file: string;
  settings: Settings;
  workspaces: Map<string, Workspace>;
}

export const RESERVED_NAMES = ['list', 'add', 'edit', 'shortcut', 'doctor', 'help', 'ai'] as const;

export const TERMINAL_IDS = [
  'auto',
  'merged',
  'wt',
  'conhost',
  'iterm',
  'terminal-app',
  'gnome-terminal',
  'konsole',
  'xfce4-terminal',
  'kitty',
  'wezterm',
  'alacritty',
  'x-terminal-emulator',
] as const;
