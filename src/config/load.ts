import fs from 'node:fs';
import { parseDocument } from 'yaml';
import type { Host } from '../host.js';
import { pathFor } from '../os.js';
import { EXIT, type Problem, WsError } from '../errors.js';
import { resolvePath } from './paths.js';
import { validateConfig, type ValidationResult } from './validate.js';

/** ~/.ws: holds config.yaml (unless WS_CONFIG points elsewhere), launcher scripts and logs. */
export function wsDir(host: Host): string {
  return pathFor(host.os).join(host.home, '.ws');
}

export function configPath(host: Host): string {
  const override = host.env.WS_CONFIG;
  if (override) {
    const r = resolvePath(override, host, host.cwd);
    if (r.ok) return r.path;
  }
  return pathFor(host.os).join(wsDir(host), 'config.yaml');
}

export function parseYaml(text: string): { data: unknown; problems: Problem[] } {
  const doc = parseDocument(text, { prettyErrors: true, uniqueKeys: true });
  const problems: Problem[] = doc.errors.map((e) => ({ message: `YAML syntax: ${e.message.split('\n')[0]}${e.linePos ? ` (line ${e.linePos[0].line})` : ''}` }));
  if (problems.length) return { data: undefined, problems };
  return { data: doc.toJS(), problems };
}

export function loadConfigText(text: string, host: Host, file: string): ValidationResult {
  const { data, problems } = parseYaml(text);
  if (problems.length) {
    return { config: { file, settings: { editor: 'code', terminal: 'auto' }, workspaces: new Map() }, problems };
  }
  return validateConfig(data, host, file);
}

/** Load and validate the config file. Throws a WsError if the file does not exist. */
export function loadConfig(host: Host): ValidationResult {
  const file = configPath(host);
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new WsError(
        EXIT.config,
        `No config file yet (looked for ${file}).\n` +
          `Create your first workspace by running "ws add" inside a project folder,\n` +
          `or run "ws edit" to start from a commented template.`,
      );
    }
    throw new WsError(EXIT.config, `Cannot read ${file}: ${(e as Error).message}`);
  }
  return loadConfigText(text, host, file);
}
