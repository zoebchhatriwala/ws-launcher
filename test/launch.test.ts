import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, it, type TestContext } from 'node:test';
import { stringify } from 'yaml';
import { tempDir } from './helpers.js';

function fixture(t: TestContext) {
  const dir = tempDir('tab-selection');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const backend = path.join(dir, 'backend');
  fs.mkdirSync(backend);
  const config = path.join(dir, 'config.yaml');
  fs.writeFileSync(config, stringify({
    settings: { editor: 'missing-editor-command' },
    workspaces: {
      demo: {
        editor: [path.join(dir, 'missing-editor')],
        explorer: [path.join(dir, 'missing-explorer')],
        terminals: [
          { name: 'backend', cwd: backend, run: 'echo selected-backend' },
          { name: 'frontend', cwd: path.join(dir, 'missing-frontend'), run: 'echo unselected-frontend' },
        ],
        apps: ['echo unselected-app'],
        urls: ['http://localhost:3000'],
      },
      empty: {},
    },
  }));
  const run = (...args: string[]) => spawnSync(process.execPath, [
    path.resolve('.test-build/src/cli.js'), ...args, '--terminal', 'merged', '--dry-run',
  ], { encoding: 'utf8', timeout: 10000, env: { ...process.env, WS_CONFIG: config, NO_COLOR: '1' } });
  return { dir, run };
}

describe('named tab CLI launches', () => {
  it('runs only the named tab despite missing unrelated folders and editor', (t) => {
    const { dir, run } = fixture(t);
    const r = run('demo', '--tab', 'backend');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /echo selected-backend/);
    assert.doesNotMatch(r.stdout, /unselected-frontend|unselected-app|http:\/\/localhost:3000|missing-editor/);
    assert.match(r.stdout, /nothing was launched and no files were written/);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['backend', 'config.yaml']);
  });

  it('checks the selected terminal folder', (t) => {
    const { run } = fixture(t);
    const r = run('demo', '--tab=frontend');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /folder does not exist: .*missing-frontend/);
    assert.doesNotMatch(r.stderr, /folder does not exist: .*missing-editor/);
    assert.equal(r.stdout, '');
  });

  it('checks other sections explicitly included with --only', (t) => {
    const { run } = fixture(t);
    const r = run('demo', '--tab', 'backend', '--only', 'editor,terminals');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /folder does not exist: .*missing-editor/);
    assert.match(r.stderr, /editor "missing-editor-command" was not found/);
  });

  it('fails the entire launch if a selected workspace lacks the named tab', (t) => {
    const { run } = fixture(t);
    const r = run('demo', 'empty', '--tab', 'backend');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no terminal tab named "backend" in workspace "empty"/);
    assert.match(r.stderr, /Nothing was launched/);
    assert.equal(r.stdout, '');
  });
});
