export type Section = 'apps' | 'editor' | 'terminals' | 'explorer' | 'urls';

/** Execution order. URLs go last because wait_for usually depends on the terminals. */
export const SECTIONS: readonly Section[] = ['apps', 'editor', 'terminals', 'explorer', 'urls'];

export interface SpawnSpec {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /**
   * Wait for this process to exit and treat a non-zero exit as a failure.
   * Used for short-lived launcher clients (osascript, gnome-terminal) whose errors matter.
   * Otherwise the process is started detached and ws does not wait for it.
   */
  wait?: boolean;
  /** Windows: pass args to the process exactly as written (for `cmd.exe /s /c "..."`). */
  verbatim?: boolean;
  /** Windows: do not show a console window for this process. */
  hide?: boolean;
}

export interface FileSpec {
  path: string;
  content: string;
  executable?: boolean;
  /** Write a UTF-8 byte order mark (Windows PowerShell 5.1 needs it to read non-ASCII). */
  bom?: boolean;
}

export interface MergedTask {
  name: string;
  spawn: SpawnSpec;
}

export interface Action {
  section: Section;
  /** Human-readable description, shown by --dry-run and in failure reports. */
  label: string;
  files: FileSpec[];
  spawns: SpawnSpec[];
  /** urls: open only once host:port accepts connections, or after the timeout. */
  waitFor?: { host: string; port: number; timeoutSec: number };
  /** terminals in merged mode: run these as children of ws with prefixed output. */
  merged?: MergedTask[];
}

export interface Plan {
  workspace: string;
  /** Terminal adapter id, or "merged". Empty if the workspace has no terminals. */
  terminal: string;
  actions: Action[];
  notes: string[];
}
