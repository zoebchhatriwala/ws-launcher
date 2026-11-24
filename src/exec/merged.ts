import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import type { MergedTask } from '../plan/types.js';
import { c } from '../ui.js';

const COLORS = [c.cyan, c.magenta, c.green, c.yellow, c.blue, c.red];

/** Noise printed by `bash -i` / `zsh -i` when they have no terminal; not useful to the user. */
const SHELL_NOISE = [
  /^\S*(bash|sh): cannot set terminal process group/,
  /^\S*(bash|sh): no job control in this shell/,
  /^\S*zsh: can't set tty pgrp/,
  /^\S*zsh: no job control in this shell/,
];

export interface MergedHandle {
  /** Resolves when every child has exited. */
  done: Promise<void>;
  /** Stop every child and its whole process tree. */
  stop(): Promise<void>;
}

export interface MergedOptions {
  write?: (line: string) => void;
  isWindows?: boolean;
}

function killTree(child: ChildProcess, isWindows: boolean, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (isWindows) {
    // A plain kill leaves grandchildren (npm -> node) running.
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, signal); // the child leads its own process group (detached)
    } catch {
      try {
        child.kill(signal);
      } catch {
        /* already gone */
      }
    }
  }
}

export function startMerged(tasks: MergedTask[], opts: MergedOptions = {}): MergedHandle {
  const write = opts.write ?? ((l: string) => process.stdout.write(l + '\n'));
  const isWindows = opts.isWindows ?? process.platform === 'win32';
  const width = Math.max(...tasks.map((t) => t.name.length));
  const children: ChildProcess[] = [];

  const exits = tasks.map((task, i) => {
    const color = COLORS[i % COLORS.length]!;
    const prefix = color(`[${task.name}]`.padEnd(width + 2)) + ' ';
    const s = task.spawn;
    return new Promise<void>((resolve) => {
      let child: ChildProcess;
      try {
        child = spawn(s.command, s.args, {
          cwd: s.cwd,
          env: s.env ? { ...process.env, ...s.env } : process.env,
          stdio: ['ignore', 'pipe', 'pipe'],
          // POSIX: own process group, so the whole tree can be signalled and an interactive
          // shell (-i) cannot take over the terminal ws is running in.
          detached: !isWindows,
          windowsHide: true,
        });
      } catch (e) {
        write(prefix + c.red(`failed to start: ${(e as Error).message}`));
        resolve();
        return;
      }
      children.push(child);
      for (const stream of [child.stdout!, child.stderr!]) {
        let buf = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk: string) => {
          buf += chunk;
          const lines = buf.split('\n');
          buf = lines.pop()!;
          for (const l of lines) emit(l);
        });
        stream.on('end', () => {
          if (buf) emit(buf);
          buf = '';
        });
      }
      function emit(raw: string) {
        const line = raw.replace(/\r$/, '');
        if (SHELL_NOISE.some((r) => r.test(line))) return;
        write(prefix + line);
      }
      child.once('error', (e) => {
        write(prefix + c.red(`failed to start: ${e.message}`));
        resolve();
      });
      child.once('close', (code, signal) => {
        write(prefix + c.dim(signal ? `stopped (${signal})` : `exited with code ${code}`));
        resolve();
      });
    });
  });

  const done = Promise.all(exits).then(() => undefined);
  let stopping: Promise<void> | undefined;

  return {
    done,
    stop() {
      if (stopping) return stopping;
      for (const ch of children) killTree(ch, isWindows, 'SIGTERM');
      const force = setTimeout(() => {
        for (const ch of children) killTree(ch, isWindows, 'SIGKILL');
      }, 3000);
      stopping = done.finally(() => clearTimeout(force));
      return stopping;
    },
  };
}
