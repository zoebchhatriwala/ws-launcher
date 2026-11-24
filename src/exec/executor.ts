import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Action, FileSpec, Plan, SpawnSpec } from '../plan/types.js';
import { c, err, note, out, warn } from '../ui.js';
import { type MergedHandle, startMerged } from './merged.js';
import { waitForPort } from './wait.js';

export interface Failure {
  workspace: string;
  label: string;
  reason: string;
}

function writeFile(f: FileSpec): void {
  fs.mkdirSync(path.dirname(f.path), { recursive: true });
  fs.writeFileSync(f.path, (f.bom ? '\uFEFF' : '') + f.content, { encoding: 'utf8', mode: f.executable ? 0o755 : 0o644 });
  if (f.executable && process.platform !== 'win32') fs.chmodSync(f.path, 0o755);
}

/**
 * Start one process. Detached ones are released immediately so they outlive ws;
 * `wait` ones are awaited and a non-zero exit is reported with their stderr.
 */
function run(s: SpawnSpec): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(s.command, s.args, {
      cwd: s.cwd,
      env: s.env ? { ...process.env, ...s.env } : process.env,
      detached: !s.wait,
      stdio: s.wait ? ['ignore', 'ignore', 'pipe'] : 'ignore',
      windowsHide: s.hide ?? false,
      windowsVerbatimArguments: s.verbatim ?? false,
    });
    child.once('error', (e: NodeJS.ErrnoException) => {
      reject(new Error(e.code === 'ENOENT' ? `"${s.command}" was not found` : e.message));
    });
    if (!s.wait) {
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
      return;
    }
    let stderr = '';
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (d: string) => (stderr += d));
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${s.command} exited with code ${code}${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`));
    });
  });
}

async function runAction(a: Action): Promise<void> {
  for (const f of a.files) writeFile(f);
  for (const s of a.spawns) await run(s);
}

/** Execute plans in order. Failing actions do not stop the remaining ones. Returns the failures. */
export async function execute(plans: Plan[]): Promise<Failure[]> {
  const failures: Failure[] = [];
  const pending: Promise<void>[] = [];
  const merged: MergedHandle[] = [];
  const multi = plans.length > 1;

  for (const plan of plans) {
    out(c.bold(`Launching ${plan.workspace}`));
    for (const n of plan.notes) note(`  ${n}`);
    for (const a of plan.actions) {
      const fail = (e: unknown) => {
        const reason = (e as Error).message;
        failures.push({ workspace: plan.workspace, label: a.label, reason });
        err(c.red(`  failed: ${a.label}: ${reason}`));
      };

      if (a.merged) {
        try {
          for (const f of a.files) writeFile(f);
          out(`  ${c.green('>')} ${a.label}`);
          const tasks = a.merged.map((t) => (multi ? { ...t, name: `${plan.workspace}:${t.name}` } : t));
          merged.push(startMerged(tasks));
        } catch (e) {
          fail(e);
        }
        continue;
      }

      if (a.waitFor) {
        const { host, port, timeoutSec } = a.waitFor;
        note(`  waiting for ${host}:${port} before opening ${a.label.replace(/^open /, '')}`);
        pending.push(
          waitForPort(host, port, timeoutSec * 1000).then(async (ok) => {
            if (!ok) warn(`${host}:${port} did not open within ${timeoutSec}s; opening anyway`);
            try {
              await runAction(a);
              out(`  ${c.green('>')} ${a.label}`);
            } catch (e) {
              fail(e);
            }
          }),
        );
        continue;
      }

      try {
        await runAction(a);
        out(`  ${c.green('>')} ${a.label}`);
      } catch (e) {
        fail(e);
      }
    }
  }

  if (merged.length) {
    let interrupted = false;
    const onSigint = () => {
      if (interrupted) return;
      interrupted = true;
      out(c.dim('\nStopping...'));
      for (const m of merged) void m.stop();
    };
    process.on('SIGINT', onSigint);
    if (process.platform !== 'win32') process.on('SIGTERM', onSigint);
    await Promise.all(merged.map((m) => m.done));
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigint);
    // After Ctrl+C, do not keep waiting for URLs whose servers were just stopped.
    if (!interrupted) await Promise.all(pending);
  } else {
    await Promise.all(pending);
  }
  return failures;
}
