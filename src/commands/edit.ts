import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Host } from '../host.js';
import { pathFor } from '../os.js';
import { EXIT } from '../errors.js';
import { configPath, loadConfigText, readConfigText } from '../config/load.js';
import { editorSpawn, openTarget } from '../plan/planner.js';
import type { SpawnSpec } from '../plan/types.js';
import { c, out } from '../ui.js';
import { configHeader, EDITOR_CANDIDATES, EXAMPLE_WORKSPACE } from './template.js';

export async function editCommand(host: Host): Promise<number> {
  const P = pathFor(host.os);
  const file = configPath(host);
  let editor: string;
  const text = readConfigText(file);
  if (text === undefined) {
    editor = EDITOR_CANDIDATES.find((e) => host.which(e)) ?? 'code';
    fs.mkdirSync(P.dirname(file), { recursive: true });
    fs.writeFileSync(file, configHeader(editor) + EXAMPLE_WORKSPACE, 'utf8');
    out(`${c.green('Created')} ${file}`);
  } else {
    editor = loadConfigText(text, host, file).config.settings.editor;
  }

  let s = editorSpawn(editor, file, host);
  if (!('command' in s)) s = openTarget(file, host);
  if (!('command' in s)) {
    out(`Open this file in any editor: ${file}`);
    return EXIT.ok;
  }
  const spec: SpawnSpec = s;
  await new Promise<void>((resolve) => {
    const child = spawn(spec.command, spec.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: spec.hide ?? false,
      windowsVerbatimArguments: spec.verbatim ?? false,
    });
    child.once('error', () => {
      out(`Could not start the editor. Open this file yourself: ${file}`);
      resolve();
    });
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  out(`Opened ${file}`);
  return EXIT.ok;
}
