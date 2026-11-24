import fs from 'node:fs';
import { type Document, isMap, isScalar, parseDocument, stringify, YAMLMap } from 'yaml';
import type { Host } from '../host.js';
import { pathFor } from '../os.js';
import { EXIT, WsError } from '../errors.js';
import { configPath } from '../config/load.js';
import { displayPathForConfig, resolvePath } from '../config/paths.js';
import { NAME_PATTERN, validateConfig } from '../config/validate.js';
import { RESERVED_NAMES } from '../config/types.js';
import { splitCommandLine } from '../plan/quote.js';
import { ask, c, confirm, isInteractive, note, out, warn } from '../ui.js';
import { detectTerminals } from './detect.js';
import { configHeader, EDITOR_CANDIDATES } from './template.js';

export interface AddOptions {
  path?: string;
  name?: string;
  yes: boolean;
}

export function defaultName(folder: string): string {
  const n = folder
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+/, '');
  return n || 'workspace';
}

function nameProblem(name: string, taken: Set<string>): string | undefined {
  if (!NAME_PATTERN.test(name)) return 'use letters, digits, ".", "_" and "-" only, starting with a letter or digit';
  if ((RESERVED_NAMES as readonly string[]).includes(name)) return `"${name}" is a ws command`;
  if (taken.has(name)) return `a workspace named "${name}" already exists`;
  return undefined;
}

function editorAvailable(editor: string, host: Host): boolean {
  const cmd = splitCommandLine(editor)[0] ?? '';
  return !!host.which(cmd) || (host.os === 'mac' && cmd === 'code');
}

export interface BuiltWorkspace {
  name: string;
  body: Record<string, unknown>;
  editorMissing: boolean;
}

/** Build the workspace entry for `folder`. Pure apart from reading the folder. */
export function buildWorkspace(folder: string, name: string, host: Host, root: string | undefined, editor: string): BuiltWorkspace {
  const P = pathFor(host.os);
  const shellName = P.basename(host.env.SHELL ?? '');
  const disp = (p: string) => displayPathForConfig(p, host, root);
  const terminals = detectTerminals(folder, shellName).map((t) => {
    const entry: Record<string, unknown> = { name: t.name, cwd: disp(t.cwd) };
    if (t.run !== undefined) entry.run = t.run;
    return entry;
  });
  const body: Record<string, unknown> = {};
  const editorMissing = !editorAvailable(editor, host);
  if (!editorMissing) body.editor = [disp(folder)];
  body.terminals = terminals;
  return { name, body, editorMissing };
}

/** Parse config text for editing; edits through the Document keep comments and formatting. */
export function editableDoc(text: string): Document {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new WsError(EXIT.config, `Cannot update the config: ${doc.errors[0]!.message.split('\n')[0]}`);
  if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  return doc;
}

/** Make sure `key` holds a block-style map, so new entries can be set in it. */
export function ensureMap(doc: Document, key: string): void {
  const existing = doc.get(key, true);
  if (!isMap(existing)) {
    const map = new YAMLMap();
    if (isScalar(existing) && existing.comment) map.commentBefore = existing.comment;
    doc.set(key, map);
  } else if (existing.flow && existing.items.length === 0) {
    existing.flow = false; // "workspaces: {}" would otherwise stay in flow style
  }
}

/** Insert a workspace into config text, keeping existing comments and formatting. */
export function insertWorkspace(text: string, name: string, body: Record<string, unknown>): string {
  const doc = editableDoc(text);
  ensureMap(doc, 'workspaces');
  doc.setIn(['workspaces', name], doc.createNode(body));
  return doc.toString({ lineWidth: 0 });
}

export async function addCommand(host: Host, opts: AddOptions): Promise<number> {
  const P = pathFor(host.os);
  const target = resolvePath(opts.path ?? '.', host, host.cwd);
  if (!target.ok) throw new WsError(EXIT.usage, target.message);
  const folder = target.path;
  if (!host.isDir(folder)) throw new WsError(EXIT.usage, `not a folder: ${folder}`);

  const file = configPath(host);
  let text: string | undefined;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new WsError(EXIT.config, `Cannot read ${file}: ${(e as Error).message}`);
  }

  let root: string | undefined;
  let editor: string;
  const taken = new Set<string>();
  if (text !== undefined) {
    const doc = parseDocument(text);
    if (doc.errors.length) {
      throw new WsError(EXIT.config, `${file} has a YAML syntax error; fix it first (run "ws doctor"): ${doc.errors[0]!.message.split('\n')[0]}`);
    }
    const { config } = validateConfig(doc.toJS(), host, file);
    root = config.settings.root;
    editor = config.settings.editor;
    const raw = doc.toJS() as { workspaces?: Record<string, unknown> } | null;
    for (const k of Object.keys(raw?.workspaces ?? {})) taken.add(k);
  } else {
    editor = EDITOR_CANDIDATES.find((e) => host.which(e)) ?? 'code';
  }

  let name = opts.name ?? defaultName(P.basename(folder));
  if (!opts.name && taken.has(name)) {
    const base = name;
    for (let k = 2; taken.has(name); k++) name = `${base}-${k}`;
  }

  const interactive = isInteractive() && !opts.yes;
  if (!interactive && !opts.yes) {
    throw new WsError(EXIT.usage, 'ws add asks questions but there is no terminal to ask in; pass --yes to accept the detected setup');
  }

  if (interactive) {
    for (;;) {
      const answer = (await ask(`Workspace name [${name}]: `)) || name;
      const problem = nameProblem(answer, taken);
      if (!problem) {
        name = answer;
        break;
      }
      out(c.red(`  ${problem}`));
    }
  } else {
    const problem = nameProblem(name, taken);
    if (problem) throw new WsError(EXIT.usage, `cannot add "${name}": ${problem}${taken.has(name) ? '; choose another with --name' : ''}`);
  }

  const built = buildWorkspace(folder, name, host, root, editor);
  out('');
  out(c.bold('Proposed workspace:'));
  out(stringify({ workspaces: { [name]: built.body } }, { lineWidth: 0 }).replace(/\n$/, ''));
  out('');
  if (built.editorMissing) {
    warn(`editor "${editor}" was not found, so no editor folder was added. Set settings.editor and add an "editor:" list with "ws edit".`);
  }

  if (interactive && !(await confirm(`Add it to ${file}?`, true))) {
    note('Nothing changed.');
    return EXIT.ok;
  }

  const base = text ?? configHeader(editor);
  const updated = insertWorkspace(base, name, built.body);
  fs.mkdirSync(P.dirname(file), { recursive: true });
  fs.writeFileSync(file, updated, 'utf8');
  out(`${c.green('Added')} workspace "${name}" to ${file}`);
  out(`Open it with:   ${c.bold(`ws ${name}`)}`);
  out(`Preview first:  ws ${name} --dry-run`);
  out(`Desktop icon:   ws shortcut ${name}`);
  return EXIT.ok;
}
