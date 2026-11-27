import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { desktopExecArg, linuxDesktopFile, macCommandFile, windowsShortcutScript } from '../src/commands/shortcut.js';
import { parseArgs } from '../src/main.js';
import { WsError } from '../src/errors.js';
import { batchEscape, cmdArg, cmdQuote, shQuote, splitCommandLine, winArg } from '../src/plan/quote.js';
import { whichIn } from '../src/host.js';
import { colorEnabled } from '../src/ui.js';
import { fakeHost } from './helpers.js';

describe('color', () => {
  it('follows NO_COLOR, then FORCE_COLOR, then the terminal', () => {
    assert.equal(colorEnabled({}, true), true);
    assert.equal(colorEnabled({}, false), false);
    assert.equal(colorEnabled({ NO_COLOR: '1', FORCE_COLOR: '1' }, true), false);
    assert.equal(colorEnabled({ NO_COLOR: '' }, true), true);
    assert.equal(colorEnabled({ FORCE_COLOR: '1' }, false), true);
    assert.equal(colorEnabled({ FORCE_COLOR: '' }, false), true);
    assert.equal(colorEnabled({ FORCE_COLOR: '0' }, true), false);
  });
});

describe('quoting', () => {
  it('winArg follows MSVCRT rules', () => {
    assert.equal(winArg('plain'), 'plain');
    assert.equal(winArg('has space'), '"has space"');
    assert.equal(winArg('C:\\dir with space\\'), '"C:\\dir with space\\\\"');
    assert.equal(winArg('say "hi"'), '"say \\"hi\\""');
    assert.equal(winArg(''), '""');
  });
  it('cmdArg also quotes cmd.exe metacharacters', () => {
    assert.equal(cmdArg('plain'), 'plain');
    assert.equal(cmdArg('C:\\code\\R&D'), '"C:\\code\\R&D"');
    for (const ch of ['&', '|', '<', '>', '^', '(', ')']) assert.equal(cmdArg(`a${ch}b`), `"a${ch}b"`);
    assert.equal(cmdArg('C:\\dir with space\\'), winArg('C:\\dir with space\\'));
  });
  it('cmdQuote doubles trailing backslashes', () => {
    assert.equal(cmdQuote('C:\\'), '"C:\\\\"');
    assert.equal(cmdQuote('C:\\a b'), '"C:\\a b"');
  });
  it('shQuote survives single quotes', () => {
    assert.equal(shQuote("it's"), `'it'\\''s'`);
  });
  it('batchEscape escapes cmd metacharacters', () => {
    assert.equal(batchEscape('a&b|c>d 100%'), 'a^&b^|c^>d 100%%');
  });
  it('splitCommandLine keeps quoted Windows paths', () => {
    assert.deepEqual(splitCommandLine('"C:\\Program Files\\Zed\\zed.exe" --new'), ['C:\\Program Files\\Zed\\zed.exe', '--new']);
    assert.deepEqual(splitCommandLine('code -n'), ['code', '-n']);
  });
});

describe('which', () => {
  it('uses PATHEXT on Windows', () => {
    const files = new Set(['C:\\a\\code.CMD'.toLowerCase(), 'c:\\b\\wt.exe']);
    const isFile = (p: string) => files.has(p.toLowerCase());
    assert.equal(whichIn('code', { PATH: 'C:\\a;C:\\b', PATHEXT: '.EXE;.CMD' }, 'win', isFile), 'C:\\a\\code.cmd');
    assert.equal(whichIn('wt', { Path: 'C:\\a;C:\\b' }, 'win', isFile), 'C:\\b\\wt.com'.replace('.com', '.exe'));
    assert.equal(whichIn('nope', { PATH: 'C:\\a' }, 'win', isFile), null);
  });
  it('searches PATH in order on POSIX', () => {
    const isFile = (p: string) => p === '/usr/bin/zsh' || p === '/bin/zsh';
    assert.equal(whichIn('zsh', { PATH: '/usr/local/bin:/usr/bin:/bin' }, 'linux', isFile), '/usr/bin/zsh');
  });
});

describe('desktop shortcuts embed absolute paths', () => {
  it('Windows .lnk script', () => {
    const s = windowsShortcutScript(fakeHost('win'), 'shop');
    assert.match(s, /\$s\.TargetPath = 'C:\\Program Files\\nodejs\\node\.exe'/);
    assert.match(s, /\$s\.Arguments = 'C:\\Users\\dev\\.*\\cli\.js shop --from-shortcut'/);
    assert.match(s, /GetFolderPath\('Desktop'\)/);
    assert.match(s, /WindowStyle = 7/);
  });
  it('macOS .command file', () => {
    assert.equal(
      macCommandFile(fakeHost('mac'), 'shop'),
      `#!/bin/sh\n# Created by "ws shortcut shop". Double-click to open the workspace.\nexec '/usr/local/bin/node' '/usr/local/lib/node_modules/ws-launcher/dist/cli.js' 'shop' --from-shortcut\n`,
    );
  });
  it('Linux .desktop file quotes Exec arguments', () => {
    assert.equal(desktopExecArg('/a b/$x"%'), '"/a b/\\$x\\"%%"');
    assert.match(linuxDesktopFile(fakeHost('linux'), 'shop'), /^Exec="\/usr\/local\/bin\/node" ".*cli\.js" "shop" "--from-shortcut"$/m);
  });
});

describe('argument parsing', () => {
  it('parses flags in both forms', () => {
    const a = parseArgs(['shop', '--dry-run', '--only=editor,urls', '--terminal', 'merged']);
    assert.deepEqual(a.positionals, ['shop']);
    assert.equal(a.dryRun, true);
    assert.deepEqual(a.only, ['editor', 'urls']);
    assert.equal(a.terminal, 'merged');
  });
  it('rejects unknown flags and sections with suggestions', () => {
    assert.throws(() => parseArgs(['--dryrun']), (e: WsError) => e.exitCode === 2 && /did you mean --dry-run/.test(e.message));
    assert.throws(() => parseArgs(['--only', 'termnals']), (e: WsError) => /did you mean "terminals"/.test(e.message));
    assert.throws(() => parseArgs(['--terminal']), (e: WsError) => /needs a value/.test(e.message));
  });
  it('supports section shortcuts and combines selections regardless of order', () => {
    const shortcuts = ['-e', '-t', '-u', '-x', '-a'];
    const sections = ['editor', 'terminals', 'urls', 'explorer', 'apps'];
    shortcuts.forEach((flag, i) => assert.deepEqual(parseArgs(['shop', flag]).only, [sections[i]]));
    assert.deepEqual(parseArgs(['shop', ...shortcuts]).only, sections);
    assert.deepEqual(parseArgs(['shop', '-e', '-e', '-t']).only, ['editor', 'terminals']);
    for (const flag of ['--only', '-o']) {
      assert.deepEqual(parseArgs(['shop', flag, 'editor,urls']).only, ['editor', 'urls']);
      assert.deepEqual(parseArgs(['shop', `${flag}=editor,urls`]).only, ['editor', 'urls']);
      assert.deepEqual(parseArgs(['shop', '-e', flag, 'editor,urls']).only, ['editor', 'urls']);
      assert.deepEqual(parseArgs(['shop', flag, 'editor,urls', '-e']).only, ['editor', 'urls']);
    }
    assert.deepEqual(parseArgs(['--', '-e']).positionals, ['-e']);
    assert.equal(parseArgs(['--', '-e']).only, undefined);
  });
  it('validates shortcut arguments', () => {
    assert.throws(() => parseArgs(['-o']), (e: WsError) => e.exitCode === 2 && /needs a value/.test(e.message));
    assert.throws(() => parseArgs(['-o=']), (e: WsError) => e.exitCode === 2 && /at least one section/.test(e.message));
    assert.throws(() => parseArgs(['-o', 'termnals']), (e: WsError) => /did you mean "terminals"/.test(e.message));
    assert.throws(() => parseArgs(['-e=urls']), (e: WsError) => e.exitCode === 2 && /does not take a value/.test(e.message));
  });
  it('selects named tabs with repeated flags in either form', () => {
    const a = parseArgs(['shop', '--tab', 'api', '--tab=web app', '--terminal', 'merged']);
    assert.deepEqual(a.positionals, ['shop']);
    assert.deepEqual(a.tabs, ['api', 'web app']);
    assert.equal(a.terminal, 'merged');
    assert.deepEqual(parseArgs(['shop', '--tab', 'api,web']).tabs, ['api,web']);
  });
  it('rejects missing or blank tab names', () => {
    for (const argv of [['--tab'], ['--tab', '--dry-run'], ['--tab='], ['--tab', '  ']]) {
      assert.throws(() => parseArgs(argv), (e: WsError) => e.exitCode === 2 && /--tab needs/.test(e.message));
    }
  });
});
