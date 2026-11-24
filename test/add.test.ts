import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { parseDocument } from 'yaml';
import { buildWorkspace, defaultName, insertWorkspace } from '../src/commands/add.js';
import { detectTerminals } from '../src/commands/detect.js';
import { configHeader, EXAMPLE_WORKSPACE } from '../src/commands/template.js';
import { loadConfigText } from '../src/config/load.js';
import type { Host } from '../src/host.js';
import { osFromPlatform } from '../src/os.js';
import { tempDir } from './helpers.js';

const root = tempDir('add');
after(() => fs.rmSync(root, { recursive: true, force: true }));

function write(rel: string, content = ''): void {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
const mkdir = (rel: string) => fs.mkdirSync(path.join(root, rel), { recursive: true });

// A monorepo-ish folder: root web app (pnpm), api with venv + compose, a Rust lib, and a non-project folder.
write('stack/package.json', JSON.stringify({ scripts: { dev: 'vite', build: 'vite build' } }));
write('stack/pnpm-lock.yaml');
write('stack/api/pyproject.toml');
mkdir('stack/api/.venv');
write('stack/api/compose.yaml');
write('stack/lib/Cargo.toml');
write('stack/server/package.json', '﻿' + JSON.stringify({ scripts: { start: 'node index.js' } })); // BOM, as Windows editors write
mkdir('stack/notes');
mkdir('stack/node_modules/x');
mkdir('empty');

/** A real-filesystem host for the current OS. */
function realishHost(home: string, which: string[] = ['code']): Host {
  const os = osFromPlatform(process.platform);
  return {
    os,
    home,
    cwd: home,
    env: { SHELL: '/bin/bash' },
    which: (c) => (which.includes(c) ? `/bin/${c}` : null),
    exists: (p) => fs.existsSync(p),
    isDir: (p) => fs.existsSync(p) && fs.statSync(p).isDirectory(),
    nodePath: process.execPath,
    entryPath: '/x/cli.js',
  };
}

describe('project detection', () => {
  it('proposes dev servers, compose, venv and shells', () => {
    const got = detectTerminals(path.join(root, 'stack'), 'bash').map((t) => ({ ...t, cwd: path.relative(root, t.cwd).replace(/\\/g, '/') }));
    assert.deepEqual(got, [
      { name: 'dev', cwd: 'stack', run: 'pnpm run dev' },
      { name: 'api-compose', cwd: 'stack/api', run: 'docker compose up' },
      { name: 'api-venv', cwd: 'stack/api', run: { win: '.\\.venv\\Scripts\\Activate.ps1', default: '. .venv/bin/activate' } },
      { name: 'lib', cwd: 'stack/lib' },
      { name: 'server', cwd: 'stack/server', run: 'pnpm run start' },
    ]);
  });

  it('uses activate.fish for fish users', () => {
    const venv = detectTerminals(path.join(root, 'stack'), 'fish').find((t) => t.name === 'api-venv')!;
    assert.deepEqual(venv.run, { win: '.\\.venv\\Scripts\\Activate.ps1', default: 'source .venv/bin/activate.fish' });
  });

  it('falls back to one plain shell', () => {
    const got = detectTerminals(path.join(root, 'empty'));
    assert.deepEqual(got, [{ name: 'shell', cwd: path.join(root, 'empty') }]);
  });

  it('derives a valid default name', () => {
    assert.equal(defaultName('My Cool App!'), 'my-cool-app');
    assert.equal(defaultName('.hidden'), 'hidden');
    assert.equal(defaultName('***'), 'workspace');
  });
});

describe('writing the config', () => {
  it('a workspace built by ws add validates without edits', () => {
    const host = realishHost(root);
    const built = buildWorkspace(path.join(root, 'stack'), 'stack', host, undefined, 'code');
    const text = insertWorkspace(configHeader('code'), 'stack', built.body);
    const r = loadConfigText(text, host, 'cfg');
    assert.deepEqual(r.problems, []);
    const ws = r.config.workspaces.get('stack')!;
    assert.deepEqual(ws.editor, [{ path: path.join(root, 'stack') }]);
    assert.equal(ws.terminals.length, 5);
    assert.match(text, /cwd: ~\/stack\/api/);
  });

  it('omits the editor list when no editor is installed', () => {
    const built = buildWorkspace(path.join(root, 'empty'), 'e', realishHost(root, []), undefined, 'code');
    assert.equal(built.editorMissing, process.platform !== 'darwin');
  });

  it('writes paths relative to settings.root', () => {
    const host = realishHost('/nonexistent-home');
    const built = buildWorkspace(path.join(root, 'stack'), 'stack', host, root, 'code');
    assert.deepEqual(built.body.editor, ['stack']);
  });

  it('keeps comments and formatting of an existing config', () => {
    const existing = `# my workspaces
version: 1

settings:
  editor: code   # VS Code

workspaces:
  # the blog
  blog:
    editor: [~/blog]   # flow style stays
`;
    const out = insertWorkspace(existing, 'shop', { terminals: [{ name: 'web', cwd: '~/shop', run: 'npm run dev' }] });
    assert.ok(out.startsWith('# my workspaces\nversion: 1\n\nsettings:\n  editor: code # VS Code\n'), out);
    assert.match(out, /# the blog\n  blog:\n    editor: \[ ~\/blog \] # flow style stays\n/);
    assert.match(out, /  shop:\n    terminals:\n      - name: web\n        cwd: ~\/shop\n        run: npm run dev\n/);
  });

  it('turns "workspaces: {}" into a block map', () => {
    const out = insertWorkspace('version: 1\nworkspaces: {}\n', 'a', { editor: ['~/a'] });
    assert.equal(out, 'version: 1\nworkspaces:\n  a:\n    editor:\n      - ~/a\n');
  });

  it('the header template survives being rewritten unchanged', () => {
    const out = insertWorkspace(configHeader('code'), 'a', { editor: ['~/a'] });
    assert.ok(out.startsWith(configHeader('code')), out);
  });

  it('adds to the template from "ws edit", keeping its comments', () => {
    const out = insertWorkspace(configHeader('code') + EXAMPLE_WORKSPACE, 'a', { editor: ['~/a'] });
    assert.match(out, /# Run "ws add" inside a project folder/);
    const data = parseDocument(out).toJS() as { workspaces: Record<string, unknown> };
    assert.deepEqual(data.workspaces, { a: { editor: ['~/a'] } });
  });
});
