import type { Host } from '../host.js';
import type { Settings, TerminalSpec, Workspace } from '../config/types.js';
import { wsDir } from '../config/load.js';
import { pathFor } from '../os.js';
import { type Problem, suggest } from '../errors.js';
import { type Action, type Plan, type Section, SECTIONS, type SpawnSpec } from './types.js';
import { cmdQuote, fileStem, splitCommandLine } from './quote.js';
import { mergedLauncher, resolveShell, type Shell, tabLauncher } from './scripts.js';
import { chooseTerminal, type TabLaunch } from './terminals.js';

export interface PlanOptions {
  only?: readonly Section[];
  /** Overrides settings.terminal for this run. */
  terminal?: string;
  /** Select terminal entries by exact name; defaults to the terminals section only. */
  tabs?: readonly string[];
}

export function runDir(host: Host, workspace: string): string {
  return pathFor(host.os).join(wsDir(host), 'run', workspace);
}

/** A command string run through the platform shell, detached. */
export function shellCommand(command: string, host: Host): SpawnSpec {
  if (host.os === 'win') return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${command}"`], verbatim: true, hide: true };
  return { command: '/bin/sh', args: ['-c', command] };
}

/** Open a URL or folder with the OS default handler. */
export function openTarget(target: string, host: Host): SpawnSpec | Problem {
  if (host.os === 'win') return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"start "" ${cmdQuote(target)}"`], verbatim: true, hide: true };
  if (host.os === 'mac') return { command: 'open', args: [target] };
  if (!host.which('xdg-open')) return { message: 'xdg-open was not found; install xdg-utils to open URLs and folders' };
  return { command: 'xdg-open', args: [target] };
}

/** How to open `target` in the configured editor. */
export function editorSpawn(editor: string, target: string, host: Host, at = 'settings.editor'): SpawnSpec | Problem {
  const [cmd, ...extra] = splitCommandLine(editor);
  if (!cmd) return { at, message: 'editor command is empty' };
  const full = host.which(cmd);
  if (!full) {
    if (host.os === 'mac' && cmd === 'code') return { command: 'open', args: ['-a', 'Visual Studio Code', target] };
    return {
      at,
      message: `editor "${cmd}" was not found on PATH. Install its command-line launcher (in VS Code: "Shell Command: Install 'code' command in PATH"), or use the full path to the program in quotes`,
    };
  }
  if (host.os === 'win' && /\.(cmd|bat)$/i.test(full)) {
    // Batch shims (code.cmd) cannot be spawned directly since Node's CVE-2024-27980 fix.
    const line = [full, ...extra, target].map(cmdQuote).join(' ');
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true, hide: true };
  }
  return { command: full, args: [...extra, target] };
}

function isProblem<T extends object>(v: T | Problem): v is Problem {
  return 'message' in v && !('command' in v) && !('kind' in v);
}

export function planWorkspace(ws: Workspace, settings: Settings, host: Host, opts: PlanOptions = {}): { plan: Plan; problems: Problem[] } {
  const sections = new Set<Section>(opts.only ?? (opts.tabs ? ['terminals'] : SECTIONS));
  const problems: Problem[] = [];
  const at = `workspaces.${ws.name}`;
  const plan: Plan = { workspace: ws.name, terminal: '', actions: [], notes: [...ws.skipped] };
  const dir = runDir(host, ws.name);

  if (opts.tabs) {
    if (!sections.has('terminals')) {
      problems.push({ at: '--tab', message: '--only must include terminals when selecting tabs' });
    }
    const names = ws.terminals.map((t) => t.name);
    for (const name of new Set(opts.tabs)) {
      if (names.includes(name)) continue;
      const s = suggest(name, names);
      problems.push({
        at: '--tab',
        message: `no terminal tab named "${name}" in workspace "${ws.name}"${s ? ` (did you mean "${s}"?)` : ''}. Available: ${names.join(', ') || '(none)'}`,
      });
    }
    if (problems.length) return { plan, problems };
  }

  const push = (section: Section, label: string, spawn: SpawnSpec | Problem, extra: Partial<Action> = {}) => {
    if (isProblem(spawn)) problems.push({ at: spawn.at ?? at, message: spawn.message });
    else plan.actions.push({ section, label, files: [], spawns: [spawn], ...extra });
  };

  for (const section of SECTIONS) {
    if (!sections.has(section)) continue;
    switch (section) {
      case 'apps':
        for (const app of ws.apps) push('apps', `start ${app}`, shellCommand(app, host));
        break;

      case 'editor': {
        // Folder's open_with, then the workspace's, then settings.editor. Report each missing editor once.
        const reported = new Set<string>();
        ws.editor.forEach((item, i) => {
          const [editor, where] = item.openWith
            ? [item.openWith, `${at}.editor[${i}].open_with`]
            : ws.openWith
              ? [ws.openWith, `${at}.open_with`]
              : [settings.editor, 'settings.editor'];
          const s = editorSpawn(editor, item.path, host, where);
          if (isProblem(s)) {
            if (!reported.has(editor)) problems.push({ at: s.at ?? at, message: s.message });
            reported.add(editor);
          } else push('editor', `open ${item.path} in ${editor}`, s);
        });
        break;
      }

      case 'terminals': {
        const terminals = opts.tabs ? ws.terminals.filter((t) => opts.tabs!.includes(t.name)) : ws.terminals;
        if (!terminals.length) break;
        const choice = chooseTerminal(host, opts.terminal ?? settings.terminal);
        if (choice.kind === 'error') {
          problems.push({ at: opts.terminal ? '--terminal' : 'settings.terminal', message: choice.message });
          break;
        }
        const stems = new Set<string>();
        const prepared: { term: TerminalSpec; shell: Shell; stem: string }[] = [];
        for (const t of terminals) {
          const shell = resolveShell(t, settings, host);
          if ('message' in shell) {
            problems.push({ at: `${at} terminal "${t.name}"`, message: shell.message });
            continue;
          }
          let stem = fileStem(t.name);
          for (let k = 2; stems.has(stem.toLowerCase()); k++) stem = `${fileStem(t.name)}-${k}`;
          stems.add(stem.toLowerCase());
          prepared.push({ term: t, shell, stem });
        }

        if (choice.kind === 'merged') {
          plan.terminal = 'merged';
          plan.notes.push(
            `Terminals run inside this window (merged mode)${choice.reason ? `: ${choice.reason}` : ''}. Press Ctrl+C to stop them.`,
          );
          const action: Action = { section: 'terminals', label: 'run terminals here (merged mode)', files: [], spawns: [], merged: [] };
          for (const { term: t, shell, stem } of prepared) {
            const m = mergedLauncher({ ws: ws.name, term: t, shell, runDir: dir, stem, host });
            if (!m) {
              plan.notes.push(`Terminal "${t.name}" has no run command, so there is nothing to run in merged mode.`);
              continue;
            }
            action.files.push(...m.files);
            action.merged!.push({ name: t.name, spawn: m.spawn });
          }
          if (action.merged!.length) plan.actions.push(action);
          break;
        }

        const adapter = choice.adapter;
        plan.terminal = adapter.id;
        const files: Action['files'] = [];
        const tabs: TabLaunch[] = prepared.map(({ term: t, shell, stem }) => {
          const l = tabLauncher({ ws: ws.name, term: t, shell, runDir: dir, stem, host });
          files.push(...l.files);
          return { name: t.name, cwd: t.cwd, argv: l.argv };
        });
        if (!tabs.length) break;
        const out = adapter.plan(tabs, { host, workspace: ws.name, runDir: dir });
        plan.actions.push({
          section: 'terminals',
          label: `open ${tabs.length} terminal${tabs.length > 1 ? 's' : ''} in ${adapter.label} (${tabs.map((t) => t.name).join(', ')})`,
          files: [...files, ...out.files],
          spawns: out.spawns,
        });
        break;
      }

      case 'explorer':
        for (const folder of ws.explorer) push('explorer', `show ${folder} in the file manager`, openTarget(folder, host));
        break;

      case 'urls':
        for (const u of ws.urls) {
          const extra: Partial<Action> = u.waitFor ? { waitFor: u.waitFor } : {};
          push('urls', `open ${u.url}`, openTarget(u.url, host), extra);
        }
        break;
    }
  }

  if (!plan.actions.length && !problems.length) {
    plan.notes.push(`Nothing to launch for "${ws.name}"${opts.only ? ` in sections ${[...sections].join(', ')}` : ''} on this OS.`);
  }
  return { plan, problems };
}
