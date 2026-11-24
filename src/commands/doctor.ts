import type { Host } from '../host.js';
import { OS_LABEL } from '../os.js';
import { EXIT, formatProblem, type Problem } from '../errors.js';
import { configPath, loadConfigText, readConfigText, wsDir } from '../config/load.js';
import { checkFolders } from '../config/validate.js';
import type { Settings } from '../config/types.js';
import { editorSpawn } from '../plan/planner.js';
import { resolveShell, shellLabel } from '../plan/scripts.js';
import { adaptersFor, chooseTerminal } from '../plan/terminals.js';
import { formatSpawn } from '../plan/print.js';
import { c, out } from '../ui.js';

export function doctorCommand(host: Host, version: string): number {
  const file = configPath(host);
  const row = (k: string, v: string) => out(`  ${k.padEnd(14)} ${v}`);
  out(c.bold('ws doctor'));
  row('ws', version);
  row('node', `${process.version} (${host.nodePath})`);
  row('OS', OS_LABEL[host.os]);
  row('config', file + (host.env.WS_CONFIG ? c.dim('  (from WS_CONFIG)') : ''));
  row('data folder', wsDir(host));

  let text: string | undefined;
  let unreadable: string | undefined;
  try {
    text = readConfigText(file);
  } catch (e) {
    unreadable = (e as Error).message;
  }
  if (unreadable) {
    out('');
    out(c.red(unreadable));
  } else if (text === undefined) {
    out('');
    out(c.yellow('No config file yet.') + ' Run "ws add" inside a project folder, or "ws edit" to start from a template.');
  }

  let settings: Settings = { editor: 'code', terminal: 'auto' };
  let problems: Problem[] = [];
  let folderProblems: Problem[] = [];
  let count = 0;
  if (text !== undefined) {
    const r = loadConfigText(text, host, file);
    settings = r.config.settings;
    problems = r.problems;
    count = r.config.workspaces.size;
    for (const ws of r.config.workspaces.values()) folderProblems.push(...checkFolders(ws, host));
  }

  const ed = editorSpawn(settings.editor, '<folder>', host);
  row('editor', 'command' in ed ? `${settings.editor} -> ${formatSpawn(ed)}` : c.red(`${settings.editor}: not found`));

  const choice = chooseTerminal(host, settings.terminal);
  const detected = adaptersFor(host.os).filter((a) => a.detect(host)).map((a) => a.id);
  const term =
    choice.kind === 'adapter' ? choice.adapter.id : choice.kind === 'merged' ? `merged${choice.reason ? ` (${choice.reason})` : ''}` : c.red(choice.message);
  row('terminal', `${term}${settings.terminal !== 'auto' ? c.dim(`  (set to ${settings.terminal})`) : ''}`);
  row('detected', detected.length ? detected.join(', ') : 'none');

  const shell = resolveShell(undefined, settings, host);
  row('shell', 'message' in shell ? c.red(shell.message) : shellLabel(shell));
  if (settings.root) row('root', settings.root);
  out('');

  if (unreadable) return EXIT.config;
  if (text === undefined) return EXIT.ok;
  if (!problems.length && !folderProblems.length) {
    out(c.green(`Config OK: ${count} workspace${count === 1 ? '' : 's'}.`));
    return EXIT.ok;
  }
  if (problems.length) {
    out(c.red(`Config has ${problems.length} problem${problems.length === 1 ? '' : 's'}:`));
    for (const p of problems) out(`  - ${formatProblem(p)}`);
  }
  if (folderProblems.length) {
    out(c.yellow(`Missing folders on this machine (${folderProblems.length}):`));
    for (const p of folderProblems) out(`  - ${formatProblem(p)}`);
  }
  return EXIT.config;
}
