import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { Host } from '../host.js';
import { pathFor } from '../os.js';
import { EXIT, WsError } from '../errors.js';
import { encodePowerShell } from '../notify.js';
import { psQuote, shQuote, winArg } from '../plan/quote.js';
import { c, note, out } from '../ui.js';

export interface ShortcutFile {
  path: string;
  content: string;
}

export function shortcutLabel(name: string): string {
  return `${name} (ws)`;
}

/** Quote one argument for a .desktop Exec= line. */
export function desktopExecArg(s: string): string {
  const escaped = s.replace(/[\\"`$]/g, (m) => '\\' + m);
  return `"${escaped.replace(/%/g, '%%')}"`;
}

/** Contents of the macOS .command file. Absolute paths: a double-clicked file does not get your PATH. */
export function macCommandFile(host: Host, name: string): string {
  return [
    '#!/bin/sh',
    `# Created by "ws shortcut ${name}". Double-click to open the workspace.`,
    `exec ${shQuote(host.nodePath)} ${shQuote(host.entryPath)} ${shQuote(name)} --from-shortcut`,
    '',
  ].join('\n');
}

export function linuxDesktopFile(host: Host, name: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${shortcutLabel(name)}`,
    `Comment=Open the ${name} workspace with ws`,
    `Exec=${[host.nodePath, host.entryPath, name, '--from-shortcut'].map(desktopExecArg).join(' ')}`,
    'Icon=utilities-terminal',
    'Terminal=false',
    'Categories=Development;',
    '',
  ].join('\n');
}

export function windowsShortcutScript(host: Host, name: string): string {
  const args = [host.entryPath, name, '--from-shortcut'].map(winArg).join(' ');
  return [
    `$desktop = [Environment]::GetFolderPath('Desktop')`,
    `$path = Join-Path $desktop ${psQuote(shortcutLabel(name) + '.lnk')}`,
    `$s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)`,
    `$s.TargetPath = ${psQuote(host.nodePath)}`,
    `$s.Arguments = ${psQuote(args)}`,
    `$s.WorkingDirectory = ${psQuote(host.home)}`,
    `$s.WindowStyle = 7`,
    `$s.Description = ${psQuote(`Open the ${name} workspace with ws`)}`,
    `$s.Save()`,
    `Write-Output $path`,
  ].join('\n');
}

function linuxDesktopDir(host: Host): string | undefined {
  const P = pathFor('linux');
  try {
    const r = spawnSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8' });
    const dir = r.stdout?.trim();
    if (r.status === 0 && dir && dir !== host.home && host.isDir(dir)) return dir;
  } catch {
    /* fall through */
  }
  const fallback = P.join(host.home, 'Desktop');
  return host.isDir(fallback) ? fallback : undefined;
}

export function shortcutCommand(host: Host, name: string): number {
  const P = pathFor(host.os);
  if (host.os === 'win') {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShell(windowsShortcutScript(host, name))], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (r.status !== 0) throw new WsError(EXIT.launch, `Could not create the shortcut: ${(r.stderr || r.error?.message || 'unknown error').trim()}`);
    out(`${c.green('Created')} ${r.stdout.trim()}`);
  } else if (host.os === 'mac') {
    const desktop = P.join(host.home, 'Desktop');
    const file = P.join(desktop, `${shortcutLabel(name)}.command`);
    fs.mkdirSync(desktop, { recursive: true });
    fs.writeFileSync(file, macCommandFile(host, name), { mode: 0o755 });
    fs.chmodSync(file, 0o755);
    out(`${c.green('Created')} ${file}`);
    note('The first double-click may ask for permission to control Terminal or iTerm; allow it once.');
  } else {
    const content = linuxDesktopFile(host, name);
    const appsDir = P.join(host.home, '.local', 'share', 'applications');
    const files = [P.join(appsDir, `ws-${name}.desktop`)];
    const desktop = linuxDesktopDir(host);
    if (desktop) files.push(P.join(desktop, `ws-${name}.desktop`));
    for (const f of files) {
      fs.mkdirSync(P.dirname(f), { recursive: true });
      fs.writeFileSync(f, content, { mode: 0o755 });
      fs.chmodSync(f, 0o755);
      // GNOME only launches desktop files marked as trusted.
      if (host.which('gio')) spawnSync('gio', ['set', f, 'metadata::trusted', 'true'], { stdio: 'ignore' });
      out(`${c.green('Created')} ${f}`);
    }
    if (!desktop) note('No desktop folder found; the shortcut is in your applications menu.');
  }
  note(`It runs: ${host.nodePath} ${host.entryPath} ${name}`);
  note('If you move or reinstall Node or ws, run this command again to update the shortcut.');
  return EXIT.ok;
}
