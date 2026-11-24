// Runs the compiled tests. Lists files explicitly because `node --test <glob>` needs Node 21+.
// Usage: node scripts/run-tests.mjs [--update]   (--update rewrites plan snapshots)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join('.test-build', 'test');
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.test.js'))
  .map((f) => path.join(dir, f));

const env = { ...process.env };
if (process.argv.includes('--update')) env.UPDATE_SNAPSHOTS = '1';

const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], { stdio: 'inherit', env });
process.exit(r.status ?? 1);
