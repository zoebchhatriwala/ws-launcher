import fs from 'node:fs';
import type { Host } from './host.js';
import { EXIT, formatProblem, type Problem, suggest, WsError } from './errors.js';
import { loadConfig } from './config/load.js';
import { checkFolders, matchWorkspace } from './config/validate.js';
import { RESERVED_NAMES, type Workspace } from './config/types.js';
import { planWorkspace } from './plan/planner.js';
import { formatPlan } from './plan/print.js';
import { type Section, SECTIONS, type Plan } from './plan/types.js';
import { execute } from './exec/executor.js';
import { addCommand } from './commands/add.js';
import { doctorCommand } from './commands/doctor.js';
import { editCommand } from './commands/edit.js';
import { shortcutCommand } from './commands/shortcut.js';
import { aiCommand } from './commands/ai.js';
import { COMMAND_TOPIC, GUIDES, guideIndex } from './help.js';
import { ask, c, err, isInteractive, out } from './ui.js';

export function version(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

export const USAGE = `ws: open a whole dev workspace with one command

Usage:
  ws                        pick a workspace from a list
  ws <name> [<name>...]     open workspaces (a unique prefix is enough)
  ws list                   list workspaces
  ws add [folder]           create a workspace from a folder (default: current folder)
  ws ai ["request"]         make a prompt for any AI chat that writes the config for you
  ws edit                   open the config file in your editor
  ws shortcut <name>        put a double-click shortcut for a workspace on the desktop
  ws doctor                 show what ws detected and check the config
  ws help <topic>           detailed guides (list below)

Options for opening:
  --dry-run                 print what would happen; launch nothing, write nothing
  --only, -o <sections>     comma-separated subset of: ${SECTIONS.join(', ')}
  -e, -t, -u, -x, -a       only editor, terminals, URLs, explorer, apps (combine flags)
  --terminal <id>           use this terminal for this run (e.g. merged, wt, kitty)
  --tab <name>              run only this named terminal tab (repeat for several)

Options for add / ai:
  --yes, -y                 save without asking
  --name <name>             workspace name (add)
  --in <folder>             folder to scan for projects (ai)
  --paste                   read the AI's reply from the clipboard and save it (ai)

Guides:
${guideIndex()}

Config: ~/.ws/config.yaml (override with WS_CONFIG). Set WS_DEBUG=1 for stack traces.`;

export function helpText(topic: string | undefined): string {
  if (!topic) return USAGE;
  const key = topic.toLowerCase();
  const guide = GUIDES[key] ?? GUIDES[COMMAND_TOPIC[key] ?? ''];
  if (!guide) {
    const s = suggest(key, [...Object.keys(GUIDES), ...Object.keys(COMMAND_TOPIC)]);
    throw new WsError(EXIT.usage, `no help topic "${topic}"${s ? ` (did you mean "${s}"?)` : ''}. Topics:\n${guideIndex()}`);
  }
  return `${c.bold(guide.title)}\n${guide.body.replace(/^\n/, '')}\n`;
}

export interface Args {
  positionals: string[];
  dryRun: boolean;
  only?: Section[];
  terminal?: string;
  tabs?: string[];
  name?: string;
  scanDir?: string;
  paste: boolean;
  yes: boolean;
  help: boolean;
  version: boolean;
  fromShortcut: boolean;
}

const SECTION_SHORTCUTS: Readonly<Record<string, Section>> = {
  '-e': 'editor',
  '-t': 'terminals',
  '-u': 'urls',
  '-x': 'explorer',
  '-a': 'apps',
};
const FLAGS = ['--dry-run', '--only', '-o', ...Object.keys(SECTION_SHORTCUTS), '--terminal', '--tab', '--name', '--in', '--paste', '--yes', '--help', '--version', '--from-shortcut'];

export function parseArgs(argv: string[]): Args {
  const a: Args = { positionals: [], dryRun: false, paste: false, yes: false, help: false, version: false, fromShortcut: false };
  const shortcutSections: Section[] = [];
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    if (raw === '--') {
      a.positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!raw.startsWith('-') || raw === '-') {
      a.positionals.push(raw);
      continue;
    }
    const eq = raw.indexOf('=');
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const section = SECTION_SHORTCUTS[flag];
    if (section) {
      if (eq > 0) throw new WsError(EXIT.usage, `${flag} does not take a value`);
      shortcutSections.push(section);
      continue;
    }
    const value = () => {
      if (eq > 0) return raw.slice(eq + 1);
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new WsError(EXIT.usage, `${flag} needs a value`);
      return v;
    };
    switch (flag) {
      case '--dry-run':
        a.dryRun = true;
        break;
      case '--yes':
      case '-y':
        a.yes = true;
        break;
      case '--help':
      case '-h':
        a.help = true;
        break;
      case '--version':
      case '-v':
        a.version = true;
        break;
      case '--from-shortcut':
        a.fromShortcut = true;
        break;
      case '--terminal':
        a.terminal = value();
        break;
      case '--tab': {
        const name = value().trim();
        if (!name) throw new WsError(EXIT.usage, '--tab needs a non-empty name');
        (a.tabs ??= []).push(name);
        break;
      }
      case '--name':
        a.name = value();
        break;
      case '--in':
        a.scanDir = value();
        break;
      case '--paste':
        a.paste = true;
        break;
      case '--only':
      case '-o': {
        const parts = value()
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const p of parts) {
          if (!(SECTIONS as readonly string[]).includes(p)) {
            const s = suggest(p, SECTIONS);
            throw new WsError(EXIT.usage, `--only: unknown section "${p}"${s ? ` (did you mean "${s}"?)` : ''}; use ${SECTIONS.join(', ')}`);
          }
        }
        if (!parts.length) throw new WsError(EXIT.usage, '--only needs at least one section');
        a.only = parts as Section[];
        break;
      }
      default: {
        const s = suggest(flag, FLAGS);
        throw new WsError(EXIT.usage, `unknown option ${flag}${s ? ` (did you mean ${s}?)` : ''}. Run "ws --help" for usage.`);
      }
    }
  }
  if (shortcutSections.length) a.only = [...new Set([...(a.only ?? []), ...shortcutSections])];
  return a;
}

function printProblems(header: string, problems: Problem[]): void {
  err(c.red(header));
  for (const p of problems) err(`  - ${formatProblem(p)}`);
}

/** Folders this launch will use, so a missing folder in a section that is not running does not block it. */
export function selectedFolders(ws: Workspace, sections: readonly Section[], tabs?: readonly string[]): Set<string> {
  const terminals = tabs ? ws.terminals.filter((t) => tabs.includes(t.name)) : ws.terminals;
  return new Set([
    ...(sections.includes('editor') ? ws.editor.map((e) => e.path) : []),
    ...(sections.includes('terminals') ? terminals.map((t) => t.cwd) : []),
    ...(sections.includes('explorer') ? ws.explorer : []),
  ]);
}

export async function launch(host: Host, queries: string[], args: Args): Promise<number> {
  const { config, problems: configProblems } = loadConfig(host);
  const problems: Problem[] = [...configProblems];
  const names = [...config.workspaces.keys()];
  const selected: Workspace[] = [];
  for (const q of queries) {
    const m = matchWorkspace(names, q);
    if (!m.ok) problems.push({ message: m.message });
    else if (!selected.some((w) => w.name === m.name)) selected.push(config.workspaces.get(m.name)!);
  }

  const plans: Plan[] = [];
  const only: readonly Section[] | undefined = args.only ?? (args.tabs ? ['terminals'] : undefined);
  for (const ws of selected) {
    problems.push(...checkFolders(ws, host, selectedFolders(ws, only ?? SECTIONS, args.tabs)));
    const r = planWorkspace(ws, config.settings, host, { only, terminal: args.terminal, tabs: args.tabs });
    problems.push(...r.problems);
    plans.push(r.plan);
  }

  if (problems.length) {
    printProblems(`Nothing was launched. ${problems.length} problem${problems.length === 1 ? '' : 's'} to fix (config: ${config.file}):`, problems);
    err(c.dim('Run "ws doctor" for more detail, or "ws edit" to open the config.'));
    return EXIT.config;
  }

  if (args.dryRun) {
    for (const p of plans) {
      for (const l of formatPlan(p)) out(l);
      out('');
    }
    out(c.dim('Dry run: nothing was launched and no files were written.'));
    return EXIT.ok;
  }

  const failures = await execute(plans);
  if (failures.length) {
    out('');
    printProblems(
      `${failures.length} action${failures.length === 1 ? '' : 's'} failed:`,
      failures.map((f) => ({ message: `${plans.length > 1 ? `[${f.workspace}] ` : ''}${f.label}: ${f.reason}` })),
    );
    return EXIT.launch;
  }
  return EXIT.ok;
}

function listCommand(host: Host): number {
  const { config, problems } = loadConfig(host);
  const ws = [...config.workspaces.values()];
  if (!ws.length) {
    out('No workspaces yet. Run "ws add" inside a project folder to create one.');
  } else {
    const width = Math.max(...ws.map((w) => w.name.length));
    for (const w of ws) out(`  ${c.bold(w.name.padEnd(width))}  ${c.dim(w.description ?? '')}`);
  }
  if (problems.length) err(c.yellow(`\nThe config has ${problems.length} problem${problems.length === 1 ? '' : 's'}; run "ws doctor" to see them.`));
  return EXIT.ok;
}

async function pickerCommand(host: Host, args: Args): Promise<number> {
  const { config } = loadConfig(host);
  const ws = [...config.workspaces.values()];
  if (!ws.length) {
    out(`No workspaces yet. Run "ws add" inside a project folder to create one (config: ${config.file}).`);
    return EXIT.config;
  }
  const width = Math.max(...ws.map((w) => w.name.length));
  const numWidth = String(ws.length).length;
  out(c.bold('Workspaces:'));
  ws.forEach((w, i) => out(`  ${String(i + 1).padStart(numWidth)}  ${c.bold(w.name.padEnd(width))}  ${c.dim(w.description ?? '')}`));
  if (!isInteractive()) {
    out('\nRun "ws <name>" to open one.');
    return EXIT.usage;
  }
  for (;;) {
    const answer = await ask('\nOpen which? (number or name, Enter to cancel): ');
    if (!answer) return EXIT.ok;
    const n = Number(answer);
    if (Number.isInteger(n) && n >= 1 && n <= ws.length) return launch(host, [ws[n - 1]!.name], args);
    const m = matchWorkspace(
      ws.map((w) => w.name),
      answer,
    );
    if (m.ok) return launch(host, [m.name], args);
    out(c.red(m.message));
  }
}

export async function main(argv: string[], host: Host): Promise<number> {
  const args = parseArgs(argv);
  if (args.version) {
    out(version());
    return EXIT.ok;
  }
  const [cmd, ...rest] = args.positionals;
  if (cmd === 'help') {
    if (rest.length > 1) throw new WsError(EXIT.usage, 'usage: ws help [topic]');
    out(helpText(rest[0]));
    return EXIT.ok;
  }
  if (args.help) {
    out(helpText(cmd && COMMAND_TOPIC[cmd] ? cmd : undefined));
    return EXIT.ok;
  }
  const extra = (max: number) => {
    if (rest.length > max) throw new WsError(EXIT.usage, `too many arguments for "ws ${cmd}": ${rest.slice(max).join(' ')}`);
  };
  switch (cmd) {
    case undefined:
      return pickerCommand(host, args);
    case 'list':
      extra(0);
      return listCommand(host);
    case 'add':
      extra(1);
      return addCommand(host, { path: rest[0], name: args.name, yes: args.yes });
    case 'edit':
      extra(0);
      return editCommand(host);
    case 'ai':
      return aiCommand(host, { request: rest.join(' '), yes: args.yes, scanDir: args.scanDir, paste: args.paste });
    case 'doctor':
      extra(0);
      return doctorCommand(host, version());
    case 'shortcut': {
      extra(1);
      if (!rest[0]) throw new WsError(EXIT.usage, 'usage: ws shortcut <workspace>');
      const { config } = loadConfig(host);
      const m = matchWorkspace([...config.workspaces.keys()], rest[0]);
      if (!m.ok) throw new WsError(EXIT.config, m.message);
      return shortcutCommand(host, m.name);
    }
    default:
      if ((RESERVED_NAMES as readonly string[]).includes(cmd)) throw new WsError(EXIT.usage, `unknown command ${cmd}`);
      return launch(host, args.positionals, args);
  }
}
