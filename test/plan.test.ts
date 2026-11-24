import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfigText } from '../src/config/load.js';
import type { Host } from '../src/host.js';
import { planWorkspace } from '../src/plan/planner.js';
import { ADAPTERS, chooseTerminal } from '../src/plan/terminals.js';
import { TERMINAL_IDS } from '../src/config/types.js';
import { buildPrompt } from '../src/commands/ai.js';
import { configHeader } from '../src/commands/template.js';
import { GUIDES } from '../src/help.js';
import { formatProblem } from '../src/errors.js';
import type { OS } from '../src/os.js';
import { fakeHost, matchSnapshot } from './helpers.js';

/** Exercises spaces in paths and a run command full of shell metacharacters. */
const SAMPLE = `
version: 1
settings:
  root: { win: 'C:\\code', default: ~/code }
workspaces:
  shop:
    editor: [shop/api, my shop/web]
    terminals:
      - name: api
        cwd: shop/api
        run:
          win: .\\.venv\\Scripts\\Activate.ps1; uvicorn main:app --reload
          default: . .venv/bin/activate && uvicorn main:app --reload
      - name: web app
        cwd: my shop/web
        run: npm run dev -- --host "0.0.0.0"; echo 'it''s done' | cat && echo "$HOME" > out.txt
      - name: shell
        cwd: shop/api
    urls:
      - url: http://localhost:3000/?a=1&b=2
        wait_for: 3000
    explorer: [shop/docs]
    apps:
      - win: '"C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"'
        mac: open -a Docker
        linux: docker desktop start
`;

function plan(host: Host, terminal?: string, extraSettings = '') {
  const text = SAMPLE.replace('settings:\n', `settings:\n${extraSettings}`);
  const { config, problems } = loadConfigText(text, host, 'cfg');
  assert.deepEqual(problems, []);
  const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host, { terminal });
  assert.deepEqual(r.problems.map(formatProblem), []);
  return r.plan;
}

const ALL_LINUX = ['gnome-terminal', 'konsole', 'xfce4-terminal', 'kitty', 'wezterm', 'alacritty', 'x-terminal-emulator', 'xdg-open', 'code', 'bash', 'zsh', 'fish', 'dash'];

const MATRIX: { name: string; os: OS; terminal: string; commands: string[]; env?: Record<string, string>; settings?: string }[] = [
  { name: 'win-wt-powershell', os: 'win', terminal: 'wt', commands: ['wt', 'code'] },
  { name: 'win-wt-cmd', os: 'win', terminal: 'wt', commands: ['wt', 'code'], settings: '  shell: cmd\n' },
  { name: 'win-conhost-pwsh', os: 'win', terminal: 'conhost', commands: ['code', 'pwsh'] },
  { name: 'win-merged', os: 'win', terminal: 'merged', commands: ['code'] },
  { name: 'mac-terminal-app-zsh', os: 'mac', terminal: 'terminal-app', commands: ['code'] },
  { name: 'mac-iterm-bash', os: 'mac', terminal: 'iterm', commands: ['code'], env: { SHELL: '/bin/bash' } },
  { name: 'mac-merged', os: 'mac', terminal: 'merged', commands: ['code'] },
  { name: 'linux-gnome-terminal-bash', os: 'linux', terminal: 'gnome-terminal', commands: ALL_LINUX },
  { name: 'linux-konsole-zsh', os: 'linux', terminal: 'konsole', commands: ALL_LINUX, env: { SHELL: '/usr/bin/zsh' } },
  { name: 'linux-xfce4-terminal-fish', os: 'linux', terminal: 'xfce4-terminal', commands: ALL_LINUX, env: { SHELL: '/usr/bin/fish' } },
  { name: 'linux-kitty-dash', os: 'linux', terminal: 'kitty', commands: ALL_LINUX, env: { SHELL: '/usr/bin/dash' } },
  { name: 'linux-wezterm', os: 'linux', terminal: 'wezterm', commands: ALL_LINUX },
  { name: 'linux-alacritty', os: 'linux', terminal: 'alacritty', commands: ALL_LINUX },
  { name: 'linux-x-terminal-emulator', os: 'linux', terminal: 'x-terminal-emulator', commands: ALL_LINUX },
  { name: 'linux-merged', os: 'linux', terminal: 'merged', commands: ALL_LINUX },
];

describe('plan snapshots (every OS and terminal adapter)', () => {
  for (const m of MATRIX) {
    it(m.name, () => {
      const host = fakeHost(m.os, { commands: m.commands, env: m.env });
      matchSnapshot(`plan-${m.name}`, plan(host, m.terminal, m.settings));
    });
  }
});

describe('terminal adapter registry', () => {
  // An adapter id is listed in several places that cannot import each other. Keep them in step.
  const ids = ADAPTERS.map((a) => a.id);

  it('settings.terminal accepts exactly auto, merged and every adapter', () => {
    assert.deepEqual([...TERMINAL_IDS].sort(), ['auto', 'merged', ...ids].sort());
  });

  it('every adapter has a snapshot test', () => {
    const tested = new Set(MATRIX.map((m) => m.terminal));
    assert.deepEqual(ids.filter((id) => !tested.has(id)), []);
  });

  it('every adapter is named in the AI prompt, the config template and the terminals guide', () => {
    const texts = { 'ws ai prompt': buildPrompt(promptContext()), 'config template': configHeader('code'), 'ws help terminals': GUIDES.terminals!.body };
    for (const [where, text] of Object.entries(texts)) {
      assert.deepEqual(ids.filter((id) => !new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(text)), [], `missing from ${where}`);
    }
  });
});

function promptContext() {
  const host = fakeHost('linux');
  return { host, settings: { editor: 'code', terminal: 'auto' }, configText: undefined, scanBase: host.home, projects: [], request: 'x' };
}

describe('planner behaviour', () => {
  it('orders sections apps, editor, terminals, explorer, urls', () => {
    const p = plan(fakeHost('win', { commands: ['wt', 'code'] }));
    assert.deepEqual(
      [...new Set(p.actions.map((a) => a.section))],
      ['apps', 'editor', 'terminals', 'explorer', 'urls'],
    );
  });

  it('never puts the run command on the emulator command line', () => {
    for (const m of MATRIX.filter((x) => x.terminal !== 'merged')) {
      const p = plan(fakeHost(m.os, { commands: m.commands, env: m.env }), m.terminal, m.settings);
      const spawns = JSON.stringify(p.actions.filter((a) => a.section === 'terminals').flatMap((a) => a.spawns));
      assert.ok(!spawns.includes('npm run dev'), `${m.name}: run text leaked into argv`);
      assert.ok(!spawns.includes('uvicorn'), `${m.name}: run text leaked into argv`);
    }
  });

  it('spawns .cmd editor shims through cmd.exe on Windows', () => {
    const p = plan(fakeHost('win', { commands: ['wt', 'code'] }));
    const ed = p.actions.find((a) => a.section === 'editor')!.spawns[0]!;
    assert.equal(ed.command, 'cmd.exe');
    assert.equal(ed.verbatim, true);
    assert.equal(ed.args[3], '""C:\\bin\\code.cmd" "C:\\code\\shop\\api""');
  });

  it('falls back to open -a for VS Code on macOS when code is not on PATH', () => {
    const p = plan(fakeHost('mac', { commands: [] }), 'terminal-app');
    const ed = p.actions.find((a) => a.section === 'editor')!.spawns[0]!;
    assert.deepEqual([ed.command, ...ed.args], ['open', '-a', 'Visual Studio Code', '/Users/dev/code/shop/api']);
  });

  it('reports a missing editor once, before launching', () => {
    const host = fakeHost('linux', { commands: ['gnome-terminal', 'xdg-open', 'bash'] });
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host);
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0]!.message, /editor "code" was not found/);
  });

  it('--only limits sections', () => {
    const host = fakeHost('linux', { commands: ALL_LINUX });
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host, { only: ['editor', 'urls'] });
    assert.deepEqual([...new Set(r.plan.actions.map((a) => a.section))], ['editor', 'urls']);
  });

  it('prefers pwsh over Windows PowerShell when installed', () => {
    const p = plan(fakeHost('win', { commands: ['wt', 'code', 'pwsh'] }));
    assert.ok(JSON.stringify(p).includes('pwsh.exe'));
  });

  it('merged mode skips terminals without a run command and says so', () => {
    const p = plan(fakeHost('linux', { commands: ALL_LINUX }), 'merged');
    const merged = p.actions.find((a) => a.merged)!;
    assert.deepEqual(
      merged.merged!.map((t) => t.name),
      ['api', 'web app'],
    );
    assert.ok(p.notes.some((n) => n.includes('"shell" has no run command')));
  });
});

describe('named terminal selection', () => {
  for (const m of MATRIX) {
    it(`selects only api with ${m.name}`, () => {
      const host = fakeHost(m.os, { commands: m.commands, env: m.env });
      const { config } = loadConfigText(SAMPLE, host, 'cfg');
      const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host, { terminal: m.terminal, tabs: ['api'] });
      assert.deepEqual(r.problems, []);
      assert.equal(r.plan.terminal, m.terminal);
      assert.deepEqual(r.plan.actions.map((a) => a.section), ['terminals']);
      const action = r.plan.actions[0]!;
      const scripts = JSON.stringify({ files: action.files, merged: action.merged });
      assert.match(scripts, /uvicorn/);
      assert.doesNotMatch(scripts, /npm run dev/);
      if (m.terminal === 'merged') assert.deepEqual(action.merged!.map((t) => t.name), ['api']);
      else assert.match(action.label, /open 1 terminal .* \(api\)$/);
    });
  }

  it('deduplicates selections, preserves config order and can include other sections', () => {
    const host = fakeHost('win', { commands: ['code'] });
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const ws = config.workspaces.get('shop')!;
    const r = planWorkspace(ws, config.settings, host, {
      tabs: ['web app', 'api', 'api'], terminal: 'merged', only: ['editor', 'terminals'],
    });
    assert.deepEqual(r.problems, []);
    assert.deepEqual([...new Set(r.plan.actions.map((a) => a.section))], ['editor', 'terminals']);
    assert.deepEqual(r.plan.actions.find((a) => a.merged)!.merged!.map((t) => t.name), ['api', 'web app']);
    assert.equal(ws.terminals.length, 3);
  });

  it('reports unknown names with workspace, suggestion and available names before planning actions', () => {
    const host = fakeHost('win');
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host, { tabs: ['api', 'web ap'] });
    assert.deepEqual(r.plan.actions, []);
    assert.equal(r.problems[0]!.at, '--tab');
    assert.match(r.problems[0]!.message, /no terminal tab named "web ap" in workspace "shop"/);
    assert.match(r.problems[0]!.message, /did you mean "web app"/);
    assert.match(r.problems[0]!.message, /Available: api, web app, shell/);
  });

  it('reports selection in a workspace with no available terminals', () => {
    const host = fakeHost('win');
    const { config } = loadConfigText('workspaces:\n  empty: {}\n', host, 'cfg');
    const r = planWorkspace(config.workspaces.get('empty')!, config.settings, host, { tabs: ['api'] });
    assert.deepEqual(r.plan.actions, []);
    assert.match(r.problems[0]!.message, /Available: \(none\)/);
  });

  it('rejects --only excluding terminals when tabs are selected', () => {
    const host = fakeHost('win');
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const r = planWorkspace(config.workspaces.get('shop')!, config.settings, host, { tabs: ['api'], only: ['editor'] });
    assert.deepEqual(r.plan.actions, []);
    assert.match(r.problems[0]!.message, /--only must include terminals/);
  });

  it('does not resolve shells for unselected terminals', () => {
    const host = fakeHost('win');
    const { config } = loadConfigText(SAMPLE, host, 'cfg');
    const ws = config.workspaces.get('shop')!;
    ws.terminals[1]!.shell = 'missing-shell';
    const r = planWorkspace(ws, config.settings, host, { tabs: ['api'], terminal: 'merged' });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.plan.actions[0]!.merged!.map((t) => t.name), ['api']);
  });
});

describe('terminal choice', () => {
  it('auto-detects per OS', () => {
    assert.equal(pick(fakeHost('win', { commands: ['wt'] })), 'wt');
    assert.equal(pick(fakeHost('win')), 'conhost');
    assert.equal(pick(fakeHost('mac', { missing: ['/Applications/iTerm.app', '/Users/dev/Applications/iTerm.app'] })), 'terminal-app');
    assert.equal(pick(fakeHost('mac', { missing: ['/Users/dev/Applications/iTerm.app'] })), 'iterm');
    assert.equal(pick(fakeHost('linux', { commands: ['konsole', 'gnome-terminal'] })), 'gnome-terminal');
  });

  it('prefers $TERMINAL and the running desktop on Linux', () => {
    const cmds = ['konsole', 'gnome-terminal', 'kitty'];
    assert.equal(pick(fakeHost('linux', { commands: cmds, env: { TERMINAL: 'kitty' } })), 'kitty');
    assert.equal(pick(fakeHost('linux', { commands: cmds, env: { XDG_CURRENT_DESKTOP: 'KDE' } })), 'konsole');
  });

  it('falls back to merged with a reason', () => {
    const noDisplay = chooseTerminal(fakeHost('linux', { commands: ['gnome-terminal'], env: { DISPLAY: undefined } }), 'auto');
    assert.deepEqual(noDisplay, { kind: 'merged', reason: 'no graphical display (DISPLAY / WAYLAND_DISPLAY not set)' });
    const none = chooseTerminal(fakeHost('linux'), 'auto');
    assert.deepEqual(none, { kind: 'merged', reason: 'no supported terminal emulator found' });
    const ssh = chooseTerminal(fakeHost('mac', { env: { SSH_CONNECTION: '1 2 3 4' } }), 'auto');
    assert.equal(ssh.kind, 'merged');
  });

  it('conhost quotes folders containing cmd.exe metacharacters', () => {
    const host = fakeHost('win');
    const choice = chooseTerminal(host, 'conhost');
    assert.equal(choice.kind, 'adapter');
    const { adapter } = choice as Extract<typeof choice, { kind: 'adapter' }>;
    const out = adapter.plan([{ name: 'api', cwd: 'C:\\code\\R&D', argv: ['cmd.exe', '/k', 'C:\\Users\\dev\\.ws\\run\\x\\api.cmd'] }], {
      host,
      workspace: 'x',
      runDir: 'C:\\Users\\dev\\.ws\\run\\x',
    });
    // Unquoted, cmd.exe would split the line at "&" and run "D cmd.exe ..." as a second command.
    assert.match(out.spawns[0]!.args.at(-1)!, /\/D "C:\\code\\R&D" cmd\.exe/);
  });

  it('explains when a configured terminal is unavailable', () => {
    const wrongOs = chooseTerminal(fakeHost('win'), 'iterm');
    assert.match((wrongOs as { message: string }).message, /not available on Windows; options here: auto, wt, conhost, merged/);
    const missing = chooseTerminal(fakeHost('linux'), 'kitty');
    assert.match((missing as { message: string }).message, /was not found on this machine/);
  });
});

function pick(host: Host): string {
  const c = chooseTerminal(host, 'auto');
  return c.kind === 'adapter' ? c.adapter.id : c.kind;
}

describe('open_with: a different editor per workspace or folder', () => {
  const text = `
workspaces:
  lead:
    open_with: cursor
    editor:
      - ~/app
      - { path: ~/app/backend, open_with: '"C:/Program Files/JetBrains/PyCharm/bin/pycharm64.exe"' }
  plain:
    editor: [~/app]
`;
  const host = fakeHost('win', { commands: ['code', 'cursor', 'wt'] });

  it('folder open_with wins over workspace open_with, which wins over settings.editor', () => {
    const { config, problems } = loadConfigText(text, host, 'cfg');
    assert.deepEqual(problems, []);
    const lead = planWorkspace(config.workspaces.get('lead')!, config.settings, host);
    assert.deepEqual(lead.problems, []);
    const ed = lead.plan.actions.filter((a) => a.section === 'editor');
    assert.equal(ed[0]!.label, String.raw`open C:\Users\dev\app in cursor`);
    assert.equal(ed[0]!.spawns[0]!.args[3], String.raw`""C:\bin\cursor.cmd" "C:\Users\dev\app""`);
    assert.match(ed[1]!.label, /backend in "C:\/Program Files\/JetBrains\/PyCharm\/bin\/pycharm64\.exe"/);
    assert.deepEqual(ed[1]!.spawns[0]!.args, [String.raw`C:\Users\dev\app\backend`]);
    const plain = planWorkspace(config.workspaces.get('plain')!, config.settings, host);
    assert.match(plain.plan.actions[0]!.label, / in code$/);
  });

  it('points at the open_with line when that editor is missing', () => {
    const h = fakeHost('win', { commands: ['code', 'wt'], missing: ['C:/Program Files/JetBrains/PyCharm/bin/pycharm64.exe'] });
    const { config } = loadConfigText(text, h, 'cfg');
    const r = planWorkspace(config.workspaces.get('lead')!, config.settings, h);
    assert.deepEqual(
      r.problems.map((p) => p.at),
      ['workspaces.lead.open_with', 'workspaces.lead.editor[1].open_with'],
    );
  });

  it('catches typos inside a folder entry', () => {
    const { problems } = loadConfigText('workspaces:\n  a:\n    editor:\n      - { path: ~/x, open_wth: idea }\n', host, 'cfg');
    assert.equal(problems.length, 1);
    assert.match(formatProblem(problems[0]!), /editor\[0\]\.open_wth: unknown key "open_wth" \(did you mean "open_with"\?\)/);
  });
});
