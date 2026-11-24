#!/usr/bin/env node
import { realHost } from './host.js';
import { EXIT, WsError } from './errors.js';
import { main } from './main.js';
import { notifyError, writeErrorLog } from './notify.js';
import { c, err, transcript } from './ui.js';

const argv = process.argv.slice(2);
const fromShortcut = argv.includes('--from-shortcut');
const host = realHost();

async function run(): Promise<number> {
  try {
    return await main(argv, host);
  } catch (e) {
    if (e instanceof WsError) {
      err(c.red('ws: ') + e.message);
      return e.exitCode;
    }
    err(c.red('ws: unexpected error: ') + (e as Error).message);
    if (process.env.WS_DEBUG) err((e as Error).stack ?? '');
    else err(c.dim('Set WS_DEBUG=1 to see the stack trace.'));
    return EXIT.launch;
  }
}

run().then((code) => {
  // A shortcut launch has no terminal to show errors in: log them and show a dialog.
  if (fromShortcut && code !== EXIT.ok) {
    const log = writeErrorLog(host, transcript);
    const summary = transcript
      .map((l) => l.replace(/\x1b\[[0-9;]*m/g, ''))
      .filter((l) => l.trim())
      .slice(-12)
      .join('\n');
    notifyError(host, 'ws could not open the workspace', `${summary}\n\nFull log: ${log}`);
  }
  process.exitCode = code;
});
