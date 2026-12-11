import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, it, type TestContext } from 'node:test';
import { stringify } from 'yaml';
import { tempDir } from './helpers.js';

// On Linux, URLs and folders open with xdg-open, which minimal machines (CI, containers) lack.
// A stub on PATH lets the URL checks pass; --dry-run never runs it.
const stubBin = tempDir('stub-bin');
after(() => fs.rmSync(stubBin, { recursive: true, force: true }));
fs.writeFileSync(path.join(stubBin, 'xdg-open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
// Windows needs no stub (and names the variable Path), so PATH is only set elsewhere.
const stubPath = process.platform === 'win32' ? {} : { PATH: `${stubBin}${path.delimiter}${process.env.PATH ?? ''}` };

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
  ], { encoding: 'utf8', timeout: 10000, env: { ...process.env, ...stubPath, WS_CONFIG: config, NO_COLOR: '1' } });
  return { dir, run, config };
}

describe('section shortcut CLI launches', () => {
  it('-e opens only the editor despite missing unrelated folders', (t) => {
    const { dir, run, config } = fixture(t);
    fs.writeFileSync(config, stringify({
      settings: { editor: `"${process.execPath}"` },
      workspaces: {
        demo: {
          editor: [path.join(dir, 'backend')],
          terminals: [{ cwd: path.join(dir, 'missing-terminal'), run: 'echo unselected-terminal' }],
          explorer: [path.join(dir, 'missing-explorer')],
          apps: ['echo unselected-app'],
          urls: ['http://localhost:3000'],
        },
      },
    }));
    const short = run('demo', '-e');
    const long = run('demo', '--only', 'editor');
    assert.equal(short.status, 0, short.stderr);
    assert.equal(short.stdout, long.stdout);
    assert.match(short.stdout, /open .*backend in/);
    assert.doesNotMatch(short.stdout, /unselected|missing-|http:\/\/localhost:3000/);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['backend', 'config.yaml']);
  });

  it('combines shortcuts and preserves named tab selection', (t) => {
    const { run } = fixture(t);
    const short = run('demo', '-t', '-u', '--tab', 'backend');
    const long = run('demo', '--only', 'terminals,urls', '--tab', 'backend');
    assert.equal(short.status, 0, short.stderr);
    assert.equal(short.stdout, long.stdout);
    assert.match(short.stdout, /echo selected-backend/);
    assert.match(short.stdout, /http:\/\/localhost:3000/);
    assert.doesNotMatch(short.stdout, /unselected|missing-editor/);
  });
});

describe('reading the config file', () => {
  const cli = (config: string, ...args: string[]) =>
    spawnSync(process.execPath, [path.resolve('.test-build/src/cli.js'), ...args], {
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, WS_CONFIG: config, NO_COLOR: '1' },
    });

  it('accepts a UTF-8 byte order mark in every command', (t) => {
    const dir = tempDir('bom');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const config = path.join(dir, 'config.yaml');
    fs.writeFileSync(config, '﻿version: 1\nworkspaces:\n  demo: {}\n');
    const doctor = cli(config, 'doctor');
    assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
    assert.match(doctor.stdout, /Config OK: 1 workspace\./);
    assert.match(cli(config, 'list').stdout, /demo/);
  });

  it('doctor reports an unreadable config instead of calling it missing', (t) => {
    const dir = tempDir('unreadable');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const r = cli(dir, 'doctor'); // a folder: reading it fails with EISDIR on every OS
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Cannot read /);
    assert.doesNotMatch(r.stdout, /No config file yet/);
  });
});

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

  it('--only checks only the folders of the sections it runs', (t) => {
    const { run } = fixture(t);
    const urls = run('demo', '--only', 'urls');
    assert.equal(urls.status, 0, urls.stderr);
    assert.match(urls.stdout, /http:\/\/localhost:3000/);
    const explorer = run('demo', '--only', 'explorer');
    assert.equal(explorer.status, 1);
    assert.match(explorer.stderr, /folder does not exist: .*missing-explorer/);
    assert.doesNotMatch(explorer.stderr, /missing-frontend|missing-editor/);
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
