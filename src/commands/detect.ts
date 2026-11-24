import fs from 'node:fs';
import path from 'node:path';

export type RunValue = string | { win: string; default: string };

export interface ProposedTerminal {
  name: string;
  cwd: string;
  run?: RunValue;
}

export const PROJECT_MARKERS = [
  'package.json',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  '.venv',
  'venv',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'Gemfile',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Makefile',
  'deno.json',
  'composer.json',
  'mix.exs',
  '.git',
];

export const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];
export const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'vendor', '__pycache__']);

const exists = (...p: string[]) => fs.existsSync(path.join(...p));

export function isProject(dir: string): boolean {
  if (PROJECT_MARKERS.some((m) => exists(dir, m))) return true;
  try {
    return fs.readdirSync(dir).some((f) => /\.(sln|csproj|fsproj)$/i.test(f));
  } catch {
    return false;
  }
}

export function packageManager(dir: string, root: string): string {
  for (const d of [dir, root]) {
    if (exists(d, 'pnpm-lock.yaml')) return 'pnpm';
    if (exists(d, 'yarn.lock')) return 'yarn';
    if (exists(d, 'bun.lockb') || exists(d, 'bun.lock')) return 'bun';
    if (exists(d, 'package-lock.json')) return 'npm';
  }
  return 'npm';
}

export function readScripts(dir: string): Record<string, unknown> {
  try {
    // Strip a UTF-8 BOM: editors on Windows often write one and JSON.parse rejects it.
    const text = fs.readFileSync(path.join(dir, 'package.json'), 'utf8').replace(/^\uFEFF/, '');
    const pkg = JSON.parse(text) as { scripts?: Record<string, unknown> };
    return pkg.scripts ?? {};
  } catch {
    return {};
  }
}

interface Runnable {
  kind: 'dev' | 'compose' | 'venv';
  run: RunValue;
}

function runnables(dir: string, root: string, shellName: string): Runnable[] {
  const out: Runnable[] = [];
  if (exists(dir, 'package.json')) {
    const scripts = readScripts(dir);
    const script = typeof scripts.dev === 'string' ? 'dev' : typeof scripts.start === 'string' ? 'start' : undefined;
    if (script) out.push({ kind: 'dev', run: `${packageManager(dir, root)} run ${script}` });
  }
  if (COMPOSE_FILES.some((f) => exists(dir, f))) out.push({ kind: 'compose', run: 'docker compose up' });
  const venv = ['.venv', 'venv'].find((v) => exists(dir, v));
  if (venv) {
    const posix = shellName === 'fish' ? `source ${venv}/bin/activate.fish` : `. ${venv}/bin/activate`;
    out.push({ kind: 'venv', run: { win: `.\\${venv}\\Scripts\\Activate.ps1`, default: posix } });
  }
  return out;
}

/**
 * Look at a folder and its immediate subfolders and propose terminals:
 * dev servers from package.json, docker compose, an activated virtualenv, or a plain shell.
 */
export function detectTerminals(root: string, shellName = ''): ProposedTerminal[] {
  const dirs: string[] = [];
  if (isProject(root)) dirs.push(root);
  let subs: string[] = [];
  try {
    subs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SKIP_DIRS.has(d.name))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    /* unreadable: fall through to a plain shell */
  }
  for (const s of subs) if (isProject(path.join(root, s))) dirs.push(path.join(root, s));

  const proposals: ProposedTerminal[] = [];
  for (const dir of dirs) {
    const isRoot = dir === root;
    const base = path.basename(dir);
    const found = runnables(dir, root, shellName);
    if (!found.length) {
      proposals.push({ name: isRoot ? 'shell' : base, cwd: dir });
      continue;
    }
    for (const r of found) {
      const name = isRoot ? r.kind : found.length === 1 ? base : `${base}-${r.kind}`;
      proposals.push({ name, cwd: dir, run: r.run });
    }
  }
  if (!proposals.length) proposals.push({ name: 'shell', cwd: root });

  const used = new Set<string>();
  for (const p of proposals) {
    let n = p.name;
    for (let k = 2; used.has(n); k++) n = `${p.name}-${k}`;
    p.name = n;
    used.add(n);
  }
  return proposals;
}
