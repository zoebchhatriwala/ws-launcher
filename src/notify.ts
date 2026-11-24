import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import type { Host } from './host.js';
import { pathFor } from './os.js';
import { wsDir } from './config/load.js';
import { appleQuote, psQuote } from './plan/quote.js';

export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export function lastErrorLog(host: Host): string {
  return pathFor(host.os).join(wsDir(host), 'last-error.log');
}

/** Save the run's output to ~/.ws/last-error.log. Returns the path. */
export function writeErrorLog(host: Host, lines: string[]): string {
  const file = lastErrorLog(host);
  try {
    fs.mkdirSync(pathFor(host.os).dirname(file), { recursive: true });
    const clean = lines.map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''));
    fs.writeFileSync(file, `${new Date().toISOString()}\n${clean.join('\n')}\n`, 'utf8');
  } catch {
    /* best effort */
  }
  return file;
}

/** Show a native dialog or notification. Used when ws was started from a desktop shortcut. */
export function notifyError(host: Host, title: string, message: string): void {
  const text = message.length > 900 ? message.slice(0, 900) + '\n...' : message;
  try {
    if (host.os === 'win') {
      const script = `Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show(${psQuote(text)}, ${psQuote(title)}, 'OK', 'Error')`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(script)], { stdio: 'ignore', windowsHide: true });
    } else if (host.os === 'mac') {
      spawnSync('osascript', ['-e', `display dialog ${appleQuote(text)} with title ${appleQuote(title)} buttons {"OK"} default button 1 with icon stop`], {
        stdio: 'ignore',
      });
    } else if (host.which('notify-send')) {
      spawnSync('notify-send', ['-u', 'critical', title, text], { stdio: 'ignore' });
    } else if (host.which('zenity')) {
      spawnSync('zenity', ['--error', `--title=${title}`, `--text=${text}`], { stdio: 'ignore' });
    }
  } catch {
    /* nothing more we can do; the log file still has the details */
  }
}
