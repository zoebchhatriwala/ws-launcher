import { spawnSync } from 'node:child_process';
import type { Host } from './host.js';

/** Copy text to the system clipboard. Returns false if no clipboard tool is available. */
export function copyToClipboard(text: string, host: Host): boolean {
  const run = (cmd: string, args: string[]) => {
    try {
      // stdout/stderr ignored: xclip keeps them open while it serves the clipboard.
      const r = spawnSync(cmd, args, { input: text, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 10000 });
      return r.status === 0;
    } catch {
      return false;
    }
  };
  if (host.os === 'win') {
    return run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::InputEncoding = [Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())',
    ]);
  }
  if (host.os === 'mac') return run('pbcopy', []);
  if (host.env.WAYLAND_DISPLAY && host.which('wl-copy')) return run('wl-copy', []);
  if (host.which('xclip')) return run('xclip', ['-selection', 'clipboard']);
  if (host.which('xsel')) return run('xsel', ['--clipboard', '--input']);
  return false;
}

/** Read text from the system clipboard, or undefined if it cannot be read. */
export function readClipboard(host: Host): string | undefined {
  const run = (cmd: string, args: string[]) => {
    try {
      const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 10 * 1024 * 1024 });
      return r.status === 0 ? r.stdout : undefined;
    } catch {
      return undefined;
    }
  };
  if (host.os === 'win') {
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw']);
  }
  if (host.os === 'mac') return run('pbpaste', []);
  if (host.env.WAYLAND_DISPLAY && host.which('wl-paste')) return run('wl-paste', ['--no-newline']);
  if (host.which('xclip')) return run('xclip', ['-selection', 'clipboard', '-o']);
  if (host.which('xsel')) return run('xsel', ['--clipboard', '--output']);
  return undefined;
}
