import type { Plan, SpawnSpec } from './types.js';
import { c } from '../ui.js';

function displayArg(s: string): string {
  return /^[A-Za-z0-9_@%+=:,./\\-]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`;
}

export function formatSpawn(s: SpawnSpec): string {
  const args = s.verbatim ? s.args.join(' ') : s.args.map(displayArg).join(' ');
  return `${displayArg(s.command)}${args ? ' ' + args : ''}`;
}

/** Human-readable plan for --dry-run: every file that would be written and every process started. */
export function formatPlan(plan: Plan): string[] {
  const lines: string[] = [];
  lines.push(c.bold(`${plan.workspace}`) + c.dim(plan.terminal ? `  (terminal: ${plan.terminal})` : ''));
  for (const n of plan.notes) lines.push(c.yellow(`  note: ${n}`));
  let section = '';
  for (const a of plan.actions) {
    if (a.section !== section) {
      section = a.section;
      lines.push(`  ${c.cyan(section)}`);
    }
    lines.push(`    ${a.label}`);
    for (const f of a.files) {
      lines.push(c.dim(`      write ${f.path}`));
      for (const l of f.content.replace(/\r/g, '').replace(/\n$/, '').split('\n')) lines.push(c.dim(`        | ${l}`));
    }
    if (a.waitFor) lines.push(`      wait for ${a.waitFor.host}:${a.waitFor.port} (up to ${a.waitFor.timeoutSec}s), then:`);
    for (const s of a.spawns) {
      lines.push(`      $ ${formatSpawn(s)}${s.cwd ? c.dim(`   (in ${s.cwd})`) : ''}`);
    }
    for (const m of a.merged ?? []) {
      lines.push(`      [${m.name}] $ ${formatSpawn(m.spawn)}${m.spawn.cwd ? c.dim(`   (in ${m.spawn.cwd})`) : ''}`);
    }
  }
  return lines;
}
