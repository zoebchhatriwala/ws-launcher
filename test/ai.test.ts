import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { aiCommand, type AiIO, applyReply, buildPrompt, extractYaml, fixPrompt, parseReply, scanProjects } from '../src/commands/ai.js';
import { GUIDES } from '../src/help.js';
import { helpText } from '../src/main.js';
import type { Host } from '../src/host.js';
import { osFromPlatform } from '../src/os.js';
import { tempDir } from './helpers.js';

const root = tempDir('ai');
after(() => fs.rmSync(root, { recursive: true, force: true }));

function write(rel: string, content = ''): void {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
write('code/org.shop/web/package.json', JSON.stringify({ scripts: { dev: 'vite', build: 'vite build', n: 1 } }));
write('code/org.shop/web/pnpm-lock.yaml');
write('code/org.shop/api/pyproject.toml');
fs.mkdirSync(path.join(root, 'code/org.shop/api/.venv'), { recursive: true });
write('code/org.shop/api/node_modules/x/package.json', '{}');
write('code/notes/readme.txt');

function host(env: Record<string, string> = {}): Host {
  return {
    os: osFromPlatform(process.platform),
    home: root,
    cwd: path.join(root, 'code'),
    env: { SHELL: '/bin/sh', PATH: '', ...env },
    // code and xdg-open "installed", so checks pass the same on every OS
    which: (c) => (c === 'code' || c === 'xdg-open' ? `/bin/${c}` : null),
    exists: (p) => fs.existsSync(p),
    isDir: (p) => fs.existsSync(p) && fs.statSync(p).isDirectory(),
    nodePath: process.execPath,
    entryPath: '/x/cli.js',
  };
}

/** A fake clipboard and keyboard: each Enter press "pastes" the next scripted reply. */
function fakeIO(replies: string[], opts: { interactive?: boolean; save?: boolean } = {}) {
  const copied: string[] = [];
  let clipboard = '';
  const io: AiIO & { copied: string[] } = {
    interactive: opts.interactive ?? true,
    copied,
    copy(t) {
      copied.push(t);
      clipboard = t;
      return true;
    },
    paste: () => clipboard,
    async waitForReply() {
      const next = replies.shift();
      if (next === undefined) return false;
      clipboard = next;
      return true;
    },
    confirmSave: async () => opts.save ?? true,
  };
  return io;
}

const reply = (yaml: string, chatter = 'Here is your config:') => `${chatter}\n\n\`\`\`yaml\n${yaml}\`\`\`\n\nI assumed Vite runs on 5173.`;

describe('ws ai: folder scan and prompt', () => {
  it('finds nested projects with scripts, skipping dependency folders', () => {
    const found = scanProjects(path.join(root, 'code'), host(), undefined);
    assert.deepEqual(
      found.map((p) => p.path),
      ['~/code/org.shop/api', '~/code/org.shop/web'],
    );
    const web = found.find((p) => p.path.endsWith('web'))!;
    assert.equal(web.packageManager, 'pnpm');
    assert.deepEqual(web.scripts, { dev: 'vite', build: 'vite build' });
    assert.ok(found[0]!.markers.includes('.venv'));
  });

  it('writes project paths relative to settings.root when set', () => {
    const found = scanProjects(path.join(root, 'code'), host(), path.join(root, 'code'));
    assert.deepEqual(
      found.map((p) => p.path),
      ['org.shop/api', 'org.shop/web'],
    );
  });

  it('the prompt carries the format, machine, projects, config and request', () => {
    const h = host();
    const prompt = buildPrompt({
      host: h,
      settings: { editor: 'code', terminal: 'auto' },
      configText: 'version: 1\n',
      scanBase: path.join(root, 'code'),
      projects: scanProjects(path.join(root, 'code'), h, undefined),
      request: 'open shop and run the dev server',
    });
    assert.match(prompt, /ws config format \(YAML\)/);
    assert.match(prompt, /Configured editor: code \(installed\)/);
    assert.match(prompt, /- ~\/code\/org.shop\/web  \[package.json\]  package manager: pnpm\n    script dev: vite/);
    assert.match(prompt, /## My current ws config\n```yaml\nversion: 1\n```/);
    assert.match(prompt, /## What I want\nopen shop and run the dev server\n$/);
  });
});

describe('ws ai: reading the reply', () => {
  it('takes the yaml block out of a chatty reply', () => {
    assert.equal(extractYaml(reply('workspaces: {}\n')), 'workspaces: {}\n');
    assert.equal(extractYaml('```\na: 1\n```'), 'a: 1\n');
    assert.equal(extractYaml('a: 1'), 'a: 1');
  });

  it('accepts settings + workspaces, or a bare workspace map', () => {
    const a = parseReply(reply('settings:\n  editor: cursor\nworkspaces:\n  shop:\n    editor: [~/x]\n'));
    assert.deepEqual(a.reply!.settings, { editor: 'cursor' });
    assert.deepEqual([...a.reply!.workspaces.keys()], ['shop']);
    const b = parseReply('```yaml\nshop:\n  editor: [~/x]\n```');
    assert.deepEqual([...b.reply!.workspaces.keys()], ['shop']);
  });

  it('explains unusable replies', () => {
    assert.match(parseReply('').problems[0]!.message, /clipboard is empty/);
    assert.match(parseReply('Sure! What folders do you use?').problems[0]!.message, /no YAML code block/);
    assert.match(parseReply('```yaml\nworkspaces: [1, 2\n```').problems[0]!.message, /not valid YAML/);
    assert.match(parseReply('```yaml\nworkspaces: [a]\n```').problems[0]!.message, /must be a map/);
  });

  it('merges into the config keeping comments and other workspaces', () => {
    const existing = '# mine\nversion: 1\nsettings:\n  editor: code   # VS Code\nworkspaces:\n  # keep me\n  blog:\n    editor: [~/blog]\n';
    const { reply: r } = parseReply(reply('settings:\n  terminal: merged\nworkspaces:\n  shop:\n    editor: [~/code/org.shop/web]\n'));
    const out = applyReply(existing, r!);
    assert.match(out, /^# mine\n/);
    assert.match(out, /editor: code # VS Code\n  terminal: merged\n/);
    assert.match(out, /# keep me\n  blog:/);
    assert.match(out, /  shop:\n    editor:\n      - ~\/code\/org.shop\/web\n/);
  });

  it('the fix prompt lists every problem', () => {
    const p = fixPrompt([{ at: 'workspaces.shop.editor[0]', message: 'folder does not exist: /x' }]);
    assert.match(p, /- workspaces\.shop\.editor\[0\]: folder does not exist: \/x/);
    assert.match(p, /corrected yaml code block/);
  });
});

describe('ws ai: the command', () => {
  it('copies the prompt, checks the reply, copies a fix request, then saves the fixed reply', async () => {
    const cfg = path.join(root, 'cfg1.yaml');
    const io = fakeIO([
      reply('workspaces:\n  shop:\n    editor: [~/code/org.shop/wbe]\n'),
      reply('workspaces:\n  shop:\n    editor: [~/code/org.shop/web]\n    terminals:\n      - { name: web, cwd: ~/code/org.shop/web, run: pnpm run dev }\n'),
    ]);
    const code = await aiCommand(host({ WS_CONFIG: cfg }), { request: 'set up shop', yes: false, paste: false }, io);
    assert.equal(code, 0);
    assert.match(io.copied[0]!, /## What I want\nset up shop/);
    assert.match(io.copied[1]!, /folder does not exist: .*wbe/);
    const saved = fs.readFileSync(cfg, 'utf8');
    assert.match(saved, /^# ws: workspace launcher config/);
    assert.match(saved, /run: pnpm run dev/);
  });

  it('writes nothing when the user declines', async () => {
    const cfg = path.join(root, 'cfg2.yaml');
    const io = fakeIO([reply('workspaces:\n  shop:\n    editor: [~/code/org.shop/web]\n')], { save: false });
    assert.equal(await aiCommand(host({ WS_CONFIG: cfg }), { request: 'x', yes: false, paste: false }, io), 0);
    assert.equal(fs.existsSync(cfg), false);
  });

  it('without a terminal, prints the prompt and stops', async () => {
    const cfg = path.join(root, 'cfg3.yaml');
    const io = fakeIO([], { interactive: false });
    assert.equal(await aiCommand(host({ WS_CONFIG: cfg }), { request: 'x', yes: false, paste: false }, io), 0);
    assert.equal(io.copied.length, 1);
    assert.equal(fs.existsSync(cfg), false);
  });

  it('--paste --yes applies the clipboard straight away', async () => {
    const cfg = path.join(root, 'cfg4.yaml');
    const io = fakeIO([], { interactive: false });
    io.copy(reply('workspaces:\n  notes:\n    explorer: [~/code/notes]\n'));
    assert.equal(await aiCommand(host({ WS_CONFIG: cfg }), { yes: true, paste: true }, io), 0);
    assert.match(fs.readFileSync(cfg, 'utf8'), /notes:\n    explorer:/);
  });

  it('--paste reports problems and exits non-zero', async () => {
    const cfg = path.join(root, 'cfg5.yaml');
    const io = fakeIO([], { interactive: false });
    io.copy(reply('workspaces:\n  list:\n    editor: [~/nope]\n'));
    assert.equal(await aiCommand(host({ WS_CONFIG: cfg }), { yes: true, paste: true }, io), 1);
    assert.equal(fs.existsSync(cfg), false);
  });
});

describe('help guides', () => {
  it('every guide fits in 80 columns', () => {
    for (const [k, g] of Object.entries(GUIDES)) {
      for (const line of g.body.split('\n')) assert.ok(line.length <= 80, `${k}: ${line.length} cols: ${line}`);
    }
  });
  it('resolves topics, command names and typos', () => {
    assert.match(helpText('config'), /The config file/);
    assert.match(helpText('shortcut'), /Desktop shortcuts/);
    assert.throws(() => helpText('confg'), /did you mean "config"/);
    assert.match(helpText(undefined), /ws help examples/);
  });
});
