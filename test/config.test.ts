import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfigText } from '../src/config/load.js';
import { resolvePath, displayPathForConfig } from '../src/config/paths.js';
import { checkFolders, matchWorkspace, parseHostPort } from '../src/config/validate.js';
import { formatProblem } from '../src/errors.js';
import type { OS } from '../src/os.js';
import { fakeHost } from './helpers.js';

const load = (text: string, os: OS = 'linux', env: Record<string, string> = {}) => loadConfigText(text, fakeHost(os, { env }), '/cfg.yaml');
const messages = (text: string, os: OS = 'linux') => load(text, os).problems.map(formatProblem);

export const SHARED_CONFIG = `
version: 1
settings:
  root: { win: 'C:\\code', default: ~/code }
  editor: code
  terminal: { win: wt, mac: iterm, linux: auto }
  shell: { win: powershell, default: zsh }
workspaces:
  shop:
    description: Shop web stack
    editor: [shop/api, shop/web]
    terminals:
      - name: api
        cwd: shop/api
        run:
          win: .\\.venv\\Scripts\\Activate.ps1; uvicorn main:app --reload
          default: . .venv/bin/activate && uvicorn main:app --reload
      - name: web
        cwd: shop/web
        run: npm run dev
      - cwd: shop/api
    urls:
      - http://localhost:5173
      - url: http://localhost:3000
        wait_for: localhost:3000
        timeout: 30
    explorer: [shop/docs]
    apps:
      - win: '"C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"'
        mac: open -a Docker
`;

describe('per-OS values', () => {
  it('the same config validates on all three platforms', () => {
    for (const os of ['win', 'mac', 'linux'] as const) {
      const host = fakeHost(os, { commands: ['wt', 'zsh'] });
      const r = loadConfigText(SHARED_CONFIG, host, 'cfg');
      assert.deepEqual(r.problems, [], `problems on ${os}`);
      assert.equal(r.config.workspaces.get('shop')!.terminals.length, 3);
    }
  });

  it('resolves the current OS key, then default', () => {
    const win = load(SHARED_CONFIG, 'win').config;
    const mac = load(SHARED_CONFIG, 'mac').config;
    const linux = load(SHARED_CONFIG, 'linux').config;
    assert.equal(win.settings.root, 'C:\\code');
    assert.equal(mac.settings.root, '/Users/dev/code');
    assert.equal(win.settings.terminal, 'wt');
    assert.equal(mac.settings.terminal, 'iterm');
    assert.equal(linux.settings.shell, 'zsh');
    assert.match(win.workspaces.get('shop')!.terminals[0]!.run!, /Activate\.ps1/);
    assert.match(mac.workspaces.get('shop')!.terminals[0]!.run!, /bin\/activate/);
  });

  it('skips items with no value for this OS and reports them', () => {
    const ws = load(SHARED_CONFIG, 'linux').config.workspaces.get('shop')!;
    assert.deepEqual(ws.apps, []);
    assert.ok(ws.skipped.some((s) => s.startsWith('apps[0]')));
    const winWs = load(SHARED_CONFIG, 'win').config.workspaces.get('shop')!;
    assert.equal(winWs.apps.length, 1);
  });

  it('a null OS value means "skip on this OS" even with a default', () => {
    const c = load(`workspaces:\n  a:\n    apps:\n      - { mac: null, default: echo hi }\n`, 'mac').config;
    assert.deepEqual(c.workspaces.get('a')!.apps, []);
  });

  it('rejects unknown OS keys with a suggestion', () => {
    const m = messages(`workspaces:\n  a:\n    apps:\n      - { windows: x, linux: y }\n`);
    assert.equal(m.length, 1);
    assert.match(m[0]!, /unknown OS key "windows"/);
  });

  it('unnamed terminals are named after their folder, made unique', () => {
    const ws = load(SHARED_CONFIG).config.workspaces.get('shop')!;
    assert.deepEqual(
      ws.terminals.map((t) => t.name),
      ['api', 'web', 'api-2'],
    );
  });
});

describe('paths', () => {
  const linux = fakeHost('linux', { env: { PROJ: '/srv/proj' } });
  const win = fakeHost('win', { env: { USERPROFILE: 'C:\\Users\\dev', PROJ: 'D:\\work' } });

  it('expands ~ and environment variables in every syntax', () => {
    assert.deepEqual(resolvePath('~/code/x', linux, undefined), { ok: true, path: '/home/dev/code/x' });
    assert.deepEqual(resolvePath('$PROJ/a', linux, undefined), { ok: true, path: '/srv/proj/a' });
    assert.deepEqual(resolvePath('${PROJ}/a', linux, undefined), { ok: true, path: '/srv/proj/a' });
    assert.deepEqual(resolvePath('%PROJ%\\a', win, undefined), { ok: true, path: 'D:\\work\\a' });
    assert.deepEqual(resolvePath('~/code', win, undefined), { ok: true, path: 'C:\\Users\\dev\\code' });
  });

  it('accepts / and \\ on every OS', () => {
    assert.deepEqual(resolvePath('C:/code/shop/', win, undefined), { ok: true, path: 'C:\\code\\shop' });
    assert.deepEqual(resolvePath('shop\\api', linux, '/home/dev/code'), { ok: true, path: '/home/dev/code/shop/api' });
  });

  it('reports unset variables and relative paths without a root', () => {
    const a = resolvePath('$NOPE/x', linux, undefined);
    assert.equal(a.ok, false);
    assert.match((a as { message: string }).message, /"NOPE" is not set/);
    const b = resolvePath('shop', linux, undefined);
    assert.equal(b.ok, false);
    assert.match((b as { message: string }).message, /settings\.root is not set/);
  });

  it('writes config paths relative to root, else under ~', () => {
    assert.equal(displayPathForConfig('/home/dev/code/shop', linux, '/home/dev/code'), 'shop');
    assert.equal(displayPathForConfig('/home/dev/other/x', linux, '/home/dev/code'), '~/other/x');
    assert.equal(displayPathForConfig('/opt/x', linux, undefined), '/opt/x');
    assert.equal(displayPathForConfig('C:\\Users\\dev\\code\\shop', win, undefined), '~/code/shop');
  });
});

describe('validation', () => {
  it('collects every problem in one pass', () => {
    const m = messages(`
settings:
  editr: code
workspaces:
  a:
    terminal:
      - cwd: /x
  b:
    terminals:
      - cwd: /y
        rn: npm start
    urls:
      - localhost:3000
`);
    assert.equal(m.length, 4, m.join('\n'));
    assert.match(m[0]!, /settings\.editr: unknown key "editr" \(did you mean "editor"\?\)/);
    assert.match(m[1]!, /workspaces\.a\.terminal: unknown key "terminal" \(did you mean "terminals"\?\)/);
    assert.match(m[2]!, /workspaces\.b\.terminals\[0\]\.rn: unknown key "rn" \(did you mean "run"\?\)/);
    assert.match(m[3]!, /not a full URL; include the scheme, e\.g\. http:\/\/localhost:3000/);
  });

  it('rejects reserved and malformed workspace names', () => {
    const m = messages(`workspaces:\n  list: {}\n  "my shop": {}\n  ok: {}\n`);
    assert.equal(m.length, 2);
    assert.match(m[0]!, /"list" is a ws command/);
    assert.match(m[1]!, /letters, digits/);
  });

  it('requires cwd on terminals and unique explicit names', () => {
    const m = messages(`workspaces:\n  a:\n    terminals:\n      - name: x\n        cwd: /a\n      - name: x\n        cwd: /b\n      - name: y\n`);
    assert.equal(m.length, 2);
    assert.match(m[0]!, /duplicate terminal name "x"/);
    assert.match(m[1]!, /needs a "cwd"/);
  });

  it('reports YAML syntax errors with a line number', () => {
    const m = messages(`workspaces:\n  a:\n    editor: [x\n`);
    assert.ok(m.length >= 1);
    assert.match(m[0]!, /YAML syntax/);
  });

  it('validates terminal ids, url timeouts and versions', () => {
    const m = messages(`version: 2\nsettings:\n  terminal: kity\nworkspaces:\n  a:\n    urls:\n      - url: http://x\n        timeout: 5\n`);
    assert.equal(m.length, 3, m.join('\n'));
    assert.match(m[0]!, /unsupported config version/);
    assert.match(m[1]!, /unknown terminal "kity" \(did you mean "kitty"\?\)/);
    assert.match(m[2]!, /timeout only applies together with wait_for/);
  });

  it('an empty config is a problem, a config without workspaces is not', () => {
    assert.equal(messages('').length, 1);
    assert.equal(messages('version: 1\n').length, 0);
  });

  it('parses wait_for forms', () => {
    assert.deepEqual(parseHostPort('3000'), { host: 'localhost', port: 3000 });
    assert.deepEqual(parseHostPort('127.0.0.1:80'), { host: '127.0.0.1', port: 80 });
    assert.deepEqual(parseHostPort('[::1]:8080'), { host: '::1', port: 8080 });
    assert.equal(parseHostPort('x:99999'), undefined);
    assert.equal(parseHostPort('nope'), undefined);
  });

  it('checks that folders exist', () => {
    const host = fakeHost('linux', { missing: ['/home/dev/code/shop/web'], files: ['/home/dev/code/shop/docs'] });
    const ws = loadConfigText(SHARED_CONFIG, host, 'cfg').config.workspaces.get('shop')!;
    const problems = checkFolders(ws, host).map(formatProblem);
    assert.ok(problems.some((p) => p.includes('editor[1]') && p.includes('does not exist')));
    assert.ok(problems.some((p) => p.includes('terminals[1].cwd')));
    assert.ok(problems.some((p) => p.includes('explorer[0]') && p.includes('not a folder')));
  });
});

describe('workspace matching', () => {
  const names = ['shop', 'shopify', 'blog', 'Notes'];
  it('prefers exact, then case-insensitive, then unique prefix', () => {
    assert.deepEqual(matchWorkspace(names, 'shop'), { ok: true, name: 'shop' });
    assert.deepEqual(matchWorkspace(names, 'notes'), { ok: true, name: 'Notes' });
    assert.deepEqual(matchWorkspace(names, 'bl'), { ok: true, name: 'blog' });
  });
  it('lists candidates for an ambiguous prefix', () => {
    const r = matchWorkspace(names, 'sh');
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, /several workspaces: shop, shopify/);
  });
  it('suggests the nearest name for unknown input', () => {
    const r = matchWorkspace(names, 'blgo');
    assert.match((r as { message: string }).message, /did you mean "blog"/);
  });
});
