import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYamlText, stringify } from 'yaml';
import type { Host } from '../host.js';
import { OS_LABEL, pathFor } from '../os.js';
import { EXIT, formatProblem, type Problem, WsError } from '../errors.js';
import { configPath, loadConfigText } from '../config/load.js';
import { displayPathForConfig, resolvePath } from '../config/paths.js';
import { checkFolders } from '../config/validate.js';
import type { Settings } from '../config/types.js';
import { planWorkspace } from '../plan/planner.js';
import { resolveShell, shellLabel } from '../plan/scripts.js';
import { chooseTerminal } from '../plan/terminals.js';
import { splitCommandLine } from '../plan/quote.js';
import { copyToClipboard, readClipboard } from '../clipboard.js';
import { ask, c, confirm, isInteractive, note, out, warn } from '../ui.js';
import { editableDoc, ensureMap } from './add.js';
import { isProject, packageManager, PROJECT_MARKERS, readScripts, SKIP_DIRS } from './detect.js';
import { configHeader, EDITOR_CANDIDATES } from './template.js';

/*
 * "ws ai" writes a prompt for any AI chat (ChatGPT, Claude, Copilot ...). The user pastes it,
 * copies the reply, and ws checks the reply and merges it into the config. No API key needed.
 */

// ---------------------------------------------------------------------------
// Folder scan: what goes into the prompt about the user's projects.
// Only folder paths, marker file names and package.json scripts. No file contents.

export interface ScannedProject {
  /** Path exactly as it should be written into the config. */
  path: string;
  markers: string[];
  packageManager?: string;
  scripts?: Record<string, string>;
}

const SCAN_SKIP = new Set([...SKIP_DIRS, 'AppData', 'Application Data', 'Library', 'Applications', 'Pictures', 'Music', 'Videos', 'Movies']);

export function scanProjects(base: string, host: Host, root: string | undefined, opts = { maxDepth: 3, maxProjects: 200, maxDirs: 4000 }): ScannedProject[] {
  const found: ScannedProject[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number) => {
    if (found.length >= opts.maxProjects || visited >= opts.maxDirs) return;
    visited++;
    if (isProject(dir)) {
      const markers = PROJECT_MARKERS.filter((m) => fs.existsSync(path.join(dir, m)));
      try {
        markers.push(...fs.readdirSync(dir).filter((f) => /\.(sln|csproj|fsproj)$/i.test(f)));
      } catch {
        /* ignore */
      }
      const p: ScannedProject = { path: displayPathForConfig(dir, host, root), markers };
      if (markers.includes('package.json')) {
        p.packageManager = packageManager(dir, base);
        const scripts = Object.entries(readScripts(dir))
          .filter((e): e is [string, string] => typeof e[1] === 'string')
          .slice(0, 15)
          .map(([k, v]) => [k, v.length > 100 ? v.slice(0, 100) + '...' : v] as const);
        if (scripts.length) p.scripts = Object.fromEntries(scripts);
      }
      found.push(p);
    }
    if (depth >= opts.maxDepth) return;
    let subs: string[] = [];
    try {
      subs = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SCAN_SKIP.has(d.name))
        .map((d) => d.name)
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }
    for (const s of subs) walk(path.join(dir, s), depth + 1);
  };
  walk(base, 0);
  return found;
}

// ---------------------------------------------------------------------------
// The prompt

const INSTRUCTIONS = `I use "ws", a command-line tool that opens a developer workspace with one command: editor windows, terminal tabs running commands, browser URLs, file-manager folders and apps. Please write the ws config for what I ask at the end.

ws config format (YAML):

version: 1
settings:
  root: ~/code          # optional base folder; relative paths resolve against it
  editor: code          # command that opens a folder (code, cursor, idea, zed, subl ...)
  terminal: auto        # auto | merged | wt | conhost | iterm | terminal-app | gnome-terminal | konsole | xfce4-terminal | kitty | wezterm | alacritty | x-terminal-emulator
  shell: pwsh           # Windows: powershell | pwsh | cmd. Elsewhere: a shell name or path
workspaces:
  <name>:               # letters, digits, ".", "_", "-"; starts with a letter or digit
    description: text   # optional
    open_with: cursor   # optional editor for this workspace, overriding settings.editor
    editor:                               # each folder opens in its own editor window
      - folder
      - { path: folder, open_with: pycharm }   # a different editor for one folder
    terminals:                            # each becomes a terminal tab
      - name: api                         # tab title, unique within the workspace
        cwd: folder                       # required
        run: command                      # optional; without it the tab is a plain shell
        shell: cmd                        # optional per-terminal shell
    urls:
      - http://localhost:5173             # plain URL, or:
      - url: http://localhost:3000
        wait_for: 3000                    # open once this port accepts connections
        timeout: 60                       # optional seconds, only with wait_for
    explorer: [folder, ...]               # folders opened in Explorer/Finder/file manager
    apps: [command, ...]                  # other commands started in the background

Every workspace section is optional. Any string value can instead be a per-OS map with keys win, mac, linux, default. These names are reserved and cannot be workspace names: list, add, edit, shortcut, doctor, help, ai.

Rules:
- Use folders from "Projects found" below, written exactly as shown there. Use another folder only if I give its path. Never invent folders.
- Terminal commands run in the shell named under "My machine", so use that shell's syntax. Start dev servers with the project's own scripts and package manager, e.g. "pnpm run dev". Activate Python virtualenvs on Windows PowerShell with ".\\.venv\\Scripts\\Activate.ps1; <command>" and in POSIX shells with ". .venv/bin/activate && <command>".
- "apps" commands run through cmd.exe on Windows and /bin/sh elsewhere without path expansion, so use absolute paths there.
- To use another editor for one workspace, set open_with on the workspace; for a single folder, use { path, open_with }. Choose from "Editor commands installed" unless I name a program.
- Add wait_for to a URL whose server starts in one of the terminals. Take the port from me or the scripts, otherwise the framework default (Vite 5173, Next.js 3000, Angular 4200, Django/uvicorn 8000, Flask 5000, Rails 3000).
- Do not change settings.root unless I ask.
- If it is unclear what I mean (for example several projects match), ask me before writing the config.

Reply with exactly one yaml code block containing only what to add or change, in this shape:

\`\`\`yaml
settings:        # only the settings to change; leave out if none
  editor: cursor
workspaces:      # each workspace to create or replace, complete
  shop:
    editor: [...]
\`\`\`

Workspaces I already have that you do not include are kept as they are. Under the code block, add one or two sentences saying what you assumed.`;

export interface PromptContext {
  host: Host;
  settings: Settings;
  configText: string | undefined;
  scanBase: string;
  projects: ScannedProject[];
  request: string;
}

export function buildPrompt(ctx: PromptContext): string {
  const { host, settings } = ctx;
  const shell = resolveShell(undefined, settings, host);
  const shellText =
    'message' in shell
      ? 'unknown'
      : shell.kind === 'powershell'
        ? `${shellLabel(shell)} (PowerShell syntax)`
        : shell.kind === 'cmd'
          ? 'cmd (batch syntax)'
          : `${shellLabel(shell)} (${shell.flavor === 'other' ? 'POSIX sh' : shell.flavor} syntax)`;
  const term = chooseTerminal(host, settings.terminal);
  const editorCmd = splitCommandLine(settings.editor)[0] ?? 'code';
  const editors = EDITOR_CANDIDATES.filter((e) => host.which(e));

  const lines = [
    INSTRUCTIONS,
    '',
    '## My machine',
    `- OS: ${OS_LABEL[host.os]}`,
    `- Home folder: ${host.home}`,
    `- Terminal shell: ${shellText}`,
    `- Terminal app: ${term.kind === 'adapter' ? term.adapter.id : term.kind === 'merged' ? 'merged' : 'none found'}`,
    `- Configured editor: ${settings.editor} (${host.which(editorCmd) ? 'installed' : 'not found on PATH'})`,
    `- Editor commands installed: ${editors.join(', ') || 'none found'}`,
    `- settings.root: ${settings.root ?? '(not set)'}`,
    '',
    `## Projects found under ${ctx.scanBase}`,
    '(path as it must be written in the config, [marker files], package.json scripts)',
  ];
  if (!ctx.projects.length) lines.push('(none)');
  for (const p of ctx.projects) {
    lines.push(`- ${p.path}  [${p.markers.join(', ')}]${p.packageManager ? `  package manager: ${p.packageManager}` : ''}`);
    for (const [k, v] of Object.entries(p.scripts ?? {})) lines.push(`    script ${k}: ${v}`);
  }
  lines.push('', '## My current ws config', '```yaml', ctx.configText?.trim() || '# (no config yet)', '```', '', '## What I want', ctx.request.trim());
  return lines.join('\n') + '\n';
}

export function fixPrompt(problems: Problem[]): string {
  return [
    'ws checked your config and found these problems:',
    ...problems.map((p) => `- ${formatProblem(p)}`),
    '',
    'Please reply with the corrected yaml code block (the complete set of changes, same shape as before).',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// The reply

export interface Reply {
  settings: Record<string, unknown>;
  workspaces: Map<string, unknown>;
}

/** The YAML inside the first ```yaml (or plain ```) block, else the whole text. */
export function extractYaml(text: string): string {
  const fenced = /```(?:ya?ml)?[ \t]*\r?\n([\s\S]*?)```/i.exec(text);
  return (fenced ? fenced[1]! : text).replace(/^\uFEFF/, '');
}

export function parseReply(text: string): { reply?: Reply; problems: Problem[] } {
  if (!text.trim()) return { problems: [{ message: 'the clipboard is empty' }] };
  let data: unknown;
  try {
    data = parseYamlText(extractYaml(text));
  } catch (e) {
    return { problems: [{ message: `the reply is not valid YAML: ${(e as Error).message.split('\n')[0]}` }] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { problems: [{ message: 'the reply has no YAML code block with "workspaces:" in it; copy the whole reply, including the code block' }] };
  }
  const o = data as Record<string, unknown>;
  const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  let wsRaw: unknown = o.workspaces;
  let settings: unknown = o.settings;
  // Also accept a bare map of workspaces ("shop: {...}") without the "workspaces:" key.
  if (wsRaw === undefined && settings === undefined) {
    wsRaw = Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'version'));
  }
  const problems: Problem[] = [];
  if (settings !== undefined && settings !== null && !isObj(settings)) problems.push({ at: 'settings', message: 'must be a map of settings' });
  if (wsRaw !== undefined && wsRaw !== null && !isObj(wsRaw)) problems.push({ at: 'workspaces', message: 'must be a map of workspace names' });
  if (problems.length) return { problems };
  const reply: Reply = {
    settings: isObj(settings) ? settings : {},
    workspaces: new Map(Object.entries(isObj(wsRaw) ? wsRaw : {})),
  };
  if (!reply.workspaces.size && !Object.keys(reply.settings).length) return { problems: [{ message: 'the reply does not contain any workspaces or settings' }] };
  return { reply, problems: [] };
}

/** Merge a reply into config text, keeping the existing comments and formatting. */
export function applyReply(base: string, reply: Reply): string {
  const doc = editableDoc(base);
  if (Object.keys(reply.settings).length) {
    ensureMap(doc, 'settings');
    for (const [k, v] of Object.entries(reply.settings)) doc.setIn(['settings', k], doc.createNode(v));
  }
  if (reply.workspaces.size) ensureMap(doc, 'workspaces');
  for (const [name, body] of reply.workspaces) doc.setIn(['workspaces', name], doc.createNode(body ?? {}));
  if (!doc.has('version')) doc.set('version', 1);
  return doc.toString({ lineWidth: 0 });
}

/** The same checks a launch runs: schema, folders, editor, terminal and shell availability. */
export function checkConfig(text: string, changed: string[], host: Host): Problem[] {
  const { config, problems } = loadConfigText(text, host, 'config');
  const out = [...problems];
  for (const name of changed) {
    const ws = config.workspaces.get(name);
    if (!ws) continue;
    out.push(...checkFolders(ws, host));
    out.push(...planWorkspace(ws, config.settings, host).problems);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The command

export interface AiOptions {
  request?: string;
  yes: boolean;
  scanDir?: string;
  /** Skip the prompt: read the AI's reply from the clipboard right away. */
  paste: boolean;
}

/** Clipboard and keyboard access, replaceable in tests. */
export interface AiIO {
  /** Whether a person is at the keyboard (TTY). */
  interactive: boolean;
  copy(text: string): boolean;
  paste(): string | undefined;
  /** Wait for Enter; false means the user wants to stop. */
  waitForReply(): Promise<boolean>;
  confirmSave(file: string): Promise<boolean>;
}

function realIO(host: Host): AiIO {
  return {
    interactive: isInteractive(),
    copy: (t) => copyToClipboard(t, host),
    paste: () => readClipboard(host),
    waitForReply: async () => {
      const a = await ask(c.bold('Copy the AI\'s whole reply, then press Enter here') + c.dim(' (or type q to stop): '));
      return a.toLowerCase() !== 'q';
    },
    confirmSave: (file) => confirm(`Save to ${file}?`, true),
  };
}

function printBlock(title: string, text: string): void {
  const rule = c.dim('-'.repeat(60));
  out(rule);
  out(c.dim(title));
  out(rule);
  out(text.replace(/\n$/, ''));
  out(rule);
}

export async function aiCommand(host: Host, opts: AiOptions, io: AiIO = realIO(host)): Promise<number> {
  const P = pathFor(host.os);
  const file = configPath(host);
  let configText: string | undefined;
  try {
    configText = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new WsError(EXIT.config, `Cannot read ${file}: ${(e as Error).message}`);
  }
  let settings: Settings = { editor: EDITOR_CANDIDATES.find((e) => host.which(e)) ?? 'code', terminal: 'auto' };
  if (configText !== undefined) {
    const r = loadConfigText(configText, host, file);
    if (r.problems.some((p) => p.message.startsWith('YAML syntax'))) throw new WsError(EXIT.config, `${file} has a YAML syntax error; fix it first (ws doctor).`);
    settings = r.config.settings;
  }
  const interactive = io.interactive;

  if (!opts.paste) {
    let request = opts.request?.trim();
    if (!request) {
      if (!interactive) throw new WsError(EXIT.usage, 'usage: ws ai "what you want to set up"');
      out(c.bold('What do you want to set up?') + c.dim(' e.g. open the shop frontend and api, run both dev servers'));
      request = await ask('> ');
      if (!request) return EXIT.ok;
    }
    let scanBase = settings.root ?? host.cwd;
    if (opts.scanDir) {
      const r = resolvePath(opts.scanDir, host, host.cwd);
      if (!r.ok) throw new WsError(EXIT.usage, `--in: ${r.message}`);
      scanBase = r.path;
    }
    if (!host.isDir(scanBase)) throw new WsError(EXIT.usage, `not a folder: ${scanBase}`);
    const projects = scanProjects(scanBase, host, settings.root);
    const prompt = buildPrompt({ host, settings, configText, scanBase, projects, request });

    printBlock('Prompt for your AI chat', prompt);
    const copied = io.copy(prompt);
    out(copied ? c.green('Copied to your clipboard.') : c.yellow('Could not use the clipboard; copy the prompt above by hand.'));
    out(`Paste it into ChatGPT, Claude, Copilot or any AI chat (${projects.length} project${projects.length === 1 ? '' : 's'} found under ${scanBase}).`);
    if (P.normalize(scanBase) === P.normalize(host.home) && !opts.scanDir) {
      note('Tip: this scanned your whole home folder. Use --in <folder> or set settings.root to aim it at your code.');
    }
    if (!interactive) {
      out('Then copy the reply and run:  ws ai --paste');
      return EXIT.ok;
    }
  }

  const base = configText ?? configHeader(settings.editor);
  for (let first = true; ; first = false) {
    if (!(opts.paste && first)) {
      if (!interactive) return EXIT.config;
      if (!(await io.waitForReply())) {
        note('Stopped. Nothing changed.');
        return EXIT.ok;
      }
    }
    const text = io.paste();
    if (text === undefined) throw new WsError(EXIT.launch, 'Could not read the clipboard. Save the reply to a file and add it with "ws edit" instead.');

    const parsed = parseReply(text);
    let problems = parsed.problems;
    let updated = '';
    if (parsed.reply) {
      updated = applyReply(base, parsed.reply);
      problems = checkConfig(updated, [...parsed.reply.workspaces.keys()], host);
    }

    if (problems.length) {
      out(c.red(`The reply has ${problems.length} problem${problems.length === 1 ? '' : 's'}:`));
      for (const p of problems) out(`  - ${formatProblem(p)}`);
      if (parsed.reply) {
        const fix = fixPrompt(problems);
        out(io.copy(fix) ? c.green('A fix request is on your clipboard: paste it into the same chat.') : 'Paste this into the same chat:\n' + fix);
      } else {
        out('Copy the AI\'s whole reply (including the ```yaml block) and try again.');
      }
      if (!interactive || opts.yes) return EXIT.config;
      continue;
    }

    const reply = parsed.reply!;
    out('');
    if (Object.keys(reply.settings).length) out(c.cyan('settings:') + '\n' + indent(stringify(reply.settings, { lineWidth: 0 })));
    for (const [name, body] of reply.workspaces) out(c.cyan(`${name}:`) + '\n' + indent(stringify(body ?? {}, { lineWidth: 0 })));
    out('');
    const existing = configText !== undefined ? ((parseYamlText(configText) as { workspaces?: Record<string, unknown> } | null)?.workspaces ?? {}) : {};
    const replacing = [...reply.workspaces.keys()].filter((n) => Object.hasOwn(existing, n));
    if (replacing.length) warn(`this replaces your existing workspace${replacing.length === 1 ? '' : 's'}: ${replacing.join(', ')}`);

    if (!opts.yes) {
      if (!interactive) {
        out('Run "ws ai --paste --yes" to save this.');
        return EXIT.ok;
      }
      if (!(await io.confirmSave(file))) {
        note('Nothing changed.');
        return EXIT.ok;
      }
    }
    fs.mkdirSync(P.dirname(file), { recursive: true });
    fs.writeFileSync(file, updated, 'utf8');
    out(`${c.green('Saved')} ${file}`);
    for (const name of reply.workspaces.keys()) out(`Open it with:  ${c.bold(`ws ${name}`)}    preview: ws ${name} --dry-run`);
    return EXIT.ok;
  }
}

function indent(yaml: string): string {
  return yaml
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => '  ' + l)
    .join('\n');
}
