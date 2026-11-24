# `ws` — one-command workspace launcher

Spec for implementation. Read the whole document before writing code; the section "Hard parts" contains the decisions that are easy to get wrong.

## 1. Problem

Developers who work across many repos repeat the same manual setup every time they start on a project: open two or three folders in the editor, open several terminals, `cd` into each, activate environments, start dev servers, open a browser tab. Switching projects means doing it all again.

This is a general-purpose tool for any developer, not a personal script. It must make no assumptions about where repos live, how they are named, which editor, terminal, shell or language stack is in use, or which OS the user is on. Everything of that kind comes from the config file or from detection.

## 2. Goal

One action brings a whole project up. The user describes each project once in a config file; after that:

- `ws shop` in any terminal (where `shop` is a workspace name the user chose), or
- a double-click on a desktop shortcut

opens the editor windows, opens the terminals with their commands running, and opens the URLs and apps for that project.

It must work on Windows, macOS and Linux from the same codebase, and the same config file should be usable on all three.

"Easy to use" is a requirement, not a nicety. Concretely:

- Adding a new project takes one command (`ws add`) and needs no YAML knowledge.
- Launching needs no flags.
- When something is wrong (missing folder, no terminal found), the message says what is wrong and what to do about it.

## 3. Non-goals for v1

- Stopping or closing a workspace (`ws stop`). Terminals are owned by the terminal emulator once launched.
- Restoring window positions or layouts, split panes.
- A GUI or tray app. Desktop shortcuts cover "one click".
- Detecting that a workspace is already open. Launching twice opens the terminals twice.
- tmux, WSL and remote/SSH targets. Keep the terminal adapter interface open enough that these can be added later.

## 4. Stack

- Node.js 20 or later, TypeScript, compiled with `tsc` to `dist/`.
- Published shape: an npm package with a `bin` entry named `ws`, publishable to the npm registry so anyone can install it with `npm install -g <package>`. Pick a package name that is free on the registry; the package name and the `ws` command name need not match. During development, install with `npm install -g .` or `npm link`.
- Include a licence file (MIT) and the `package.json` fields a public package needs (`description`, `keywords`, `repository`, `engines`, `files`).
- Runtime dependencies: `yaml` only. Use `node:readline` for prompts and `node:test` for tests. Do not add a CLI framework; the command surface is small.
- The command is `ws`, not `switch`: `switch` is a reserved word in PowerShell and cannot be invoked as a command there. Before settling, confirm `ws` does not collide with an existing command or alias on the three platforms; if it does, fall back to `wsp` and use that everywhere.

## 5. Config

One file for all workspaces: `~/.ws/config.yaml` on every OS (`%USERPROFILE%\.ws\config.yaml` on Windows). The environment variable `WS_CONFIG` overrides the path. Generated launcher scripts live in `~/.ws/run/`.

```yaml
version: 1

settings:
  root: ~/code            # optional; relative paths below resolve against this
  editor: code            # any command that accepts a folder path (code, cursor, zed, idea ...)
  terminal: auto          # auto, or a specific adapter id, or "merged" (see section 7)

workspaces:
  shop:
    description: Shop web stack
    editor:                           # folders to open in the editor, one window each
      - shop/api
      - shop/web
    terminals:
      - name: api
        cwd: shop/api
        run:                          # per-OS value
          win: .venv\Scripts\Activate.ps1; uvicorn main:app --reload
          default: source .venv/bin/activate && uvicorn main:app --reload
      - name: web
        cwd: shop/web
        run: npm run dev              # plain string: same on every OS
      - name: shell
        cwd: shop/api                 # no "run": just an open shell in that folder
    urls:
      - url: http://localhost:3000
        wait_for: localhost:3000      # optional: open only once this host:port accepts connections
    explorer:                         # folders to open in the file manager
      - shop/api/docs
    apps:                             # other programs to start, detached
      - win: '"C:\Program Files\Docker\Docker\Docker Desktop.exe"'
        mac: open -a Docker
```

The names, paths and commands in this example are illustrative. Nothing in the code may depend on them.

Rules:

- **Every section of a workspace is optional.** A workspace with only `editor` is valid.
- **Paths**: expand a leading `~` and `$VAR` / `%VAR%`. Relative paths resolve against `settings.root`; if `root` is unset, a relative path is a validation error. Accept `/` and `\` on every OS and normalise.
- **Per-OS values**: anywhere a command string is expected (`run`, an `apps` entry, `settings.editor`) the value may be a string or a map with keys `win`, `mac`, `linux`, `default`. Resolution: the current OS key, else `default`. If neither exists, that item is skipped on this OS and `--dry-run` says so. This is what makes one config file work on three machines.
- **`urls`** entries may be a bare string (`- http://localhost:3000`) or the object form shown above. `wait_for` times out after 60 seconds by default (`timeout: <seconds>` overrides), and on timeout prints a warning and opens the URL anyway.
- **Shell per terminal**: optional `shell:` on a terminal or in `settings`. Windows values: `powershell`, `pwsh`, `cmd`. Default on Windows: `pwsh` if it is on PATH, otherwise `powershell`. On macOS and Linux the default is `$SHELL`.
- **Unknown keys** are a validation error that names the key and the nearest valid one. Typos must not be silently ignored.
- **Validation happens before anything launches.** Collect all problems (unknown workspace, missing folder, bad type) and print them together, then exit non-zero without launching anything. A half-launched workspace is worse than none.

## 6. Commands

| Command | Behaviour |
|---|---|
| `ws` | Interactive picker: numbered list of workspaces with descriptions; type a number or a name prefix. If no config exists, explain how to create one with `ws add`. |
| `ws <name> [<name> ...]` | Launch those workspaces. A unique prefix is accepted (`ws sh` for `shop`). An ambiguous prefix lists the candidates. |
| `ws list` | Names and descriptions. |
| `ws add [path]` | Create a workspace from a folder (default: current directory). See below. |
| `ws edit` | Open the config file in the configured editor. |
| `ws shortcut <name>` | Create a desktop shortcut that launches the workspace. See section 8. |
| `ws doctor` | Print the config path, detected OS, editor, terminal adapter and shell, and validate the config. This is what the user runs when something does not work. |

Flags for launching: `--dry-run` prints every action that would be taken (resolved paths, exact argv per process) and launches nothing. `--only editor,terminals,urls,explorer,apps` limits which sections run. `--terminal <id>` overrides the adapter for one run.

Reserved subcommand names (`list`, `add`, `edit`, `shortcut`, `doctor`, `help`) cannot be workspace names; reject them in validation.

### `ws add`

This is how most users will ever touch the config, so it must produce a working workspace without hand-editing.

1. Ask for a name (default: the folder name, lower-cased, with spaces replaced by `-`).
2. Inspect the folder and its immediate subfolders and propose terminals:

   | Found | Proposed terminal |
   |---|---|
   | `package.json` with a `dev` script (else `start`) | `<pm> run dev`, where `<pm>` is chosen by lockfile: `pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`, otherwise `npm` |
   | `docker-compose.yml` / `compose.yaml` | `docker compose up` |
   | `.venv` or `venv` directory | a shell that activates it, written as a per-OS value |
   | `Cargo.toml`, `go.mod`, anything else | a plain shell in that folder |

3. Show the proposed workspace as YAML and ask for confirmation. On yes, append it to the config, creating the file with a commented header if it does not exist.
4. Edit the file through the `yaml` package's Document API so that existing comments and formatting are preserved. Never rewrite the user's file from a plain object.
5. If `settings.root` is unset and the folder is under the home directory, write absolute paths with `~`. If the folder is under `root`, write paths relative to it.

`ws add --yes` accepts all proposals without prompting.

## 7. Architecture

Three layers, and the separation is what makes the tool testable on one OS:

1. **Config**: load, validate, resolve per-OS values and paths. Pure, takes the platform as a parameter.
2. **Planner**: turns a resolved workspace into a `Plan`, an ordered list of actions (`openEditor`, `openTerminals`, `openUrl`, `openExplorer`, `startApp`), each carrying the exact `{ command, args, cwd, options }` to spawn and any files to write first. Pure, takes platform and detected-tools as parameters. `--dry-run` prints this plan.
3. **Executor**: writes the files and spawns the processes. The only layer with side effects.

Order of execution: apps, editor, terminals, explorer, urls. URLs go last because their `wait_for` depends on the terminals having started. `wait_for` polling must not block the process from finishing the other actions.

### Terminal adapters

Each adapter implements: `id`, `detect(env) -> boolean`, and `plan(terminals, workspaceName) -> spawn specs`.

| OS | Adapters, in auto-detection order |
|---|---|
| Windows | `wt` (Windows Terminal), `conhost` (plain `cmd /c start`, one window per terminal) |
| macOS | `iterm` (if iTerm2 is installed), `terminal-app` |
| Linux | whichever of `gnome-terminal`, `konsole`, `xfce4-terminal`, `kitty`, `wezterm`, `alacritty` is on PATH, preferring the one named by `$TERMINAL` or matching the running desktop; then `x-terminal-emulator` |
| all | `merged` (final fallback, see below) |

Where the emulator supports it, all terminals of a workspace open as tabs in one new window titled with the workspace name, each tab titled with the terminal's `name`. Where it does not (Terminal.app without accessibility permission, alacritty), open one window per terminal. Do not use keystroke-injection AppleScript to fake tabs; it needs accessibility permission and fails confusingly.

### `merged` mode

Runs every terminal's `run` command as a child process of `ws` itself, in the current terminal, with each output line prefixed by a coloured `[name]`. Ctrl+C stops all children, including their process trees (on Windows this needs `taskkill /T /F` on each child PID; a plain `kill` leaves `npm`'s grandchildren running). Terminals without `run` are skipped with a one-line note.

This mode has no dependency on any terminal emulator, so it is the guaranteed-to-work path on any machine, over SSH, and in CI. It is selected automatically when no adapter is detected, and explicitly with `terminal: merged` or `--terminal merged`.

## 8. Hard parts

These are the places a straightforward implementation breaks. Treat each as a requirement.

**Never pass the user's command through terminal-emulator arguments.** Quoting rules differ per emulator and per shell, and `wt` treats `;` as its own subcommand separator. Instead, for each terminal write a launcher script to `~/.ws/run/<workspace>/<terminal>.<ext>` and have the emulator run that file. The script sets the tab title, changes to `cwd`, runs the command, and leaves the user in a live shell afterwards.

- Windows, PowerShell: a `.ps1` run as `powershell -NoExit -ExecutionPolicy Bypass -File <script>`. `-NoExit` keeps the session open after the command ends or is interrupted.
- Windows, `cmd`: a `.cmd` run as `cmd /k <script>`.
- macOS / Linux: a script that ends with `exec "$SHELL" -i`, so the tab stays open with a usable shell after the command exits or is stopped with Ctrl+C.

**Tools installed through shell rc files must be found.** `nvm`, `pyenv`, `conda`, `asdf` and similar put themselves on PATH from `.zshrc` / `.bashrc`, which a non-interactive script does not read. On macOS and Linux, run the launcher script through the user's shell in interactive mode (`"$SHELL" -i <script>`) so `npm run dev` works for an nvm user. If `$SHELL` is not bash or zsh (fish, nushell), the user's command is written in that shell's syntax by the user; still run it with `$SHELL`. Test this case explicitly with a command that only exists via an rc file.

**Terminal windows must outlive `ws`.** Spawn emulators and apps detached, with stdio ignored, and `unref()` them, so `ws` exits immediately and closing the terminal that ran `ws` does not kill the launched windows. `merged` mode is the exception: there `ws` is the parent on purpose.

**Spawning `.cmd` shims on Windows.** `code` on Windows is `code.cmd`. Since Node's fix for CVE-2024-27980, `spawn('code.cmd', ...)` without `shell: true` throws `EINVAL`. Resolve the editor command to a full path and spawn through `cmd.exe /d /s /c` with correctly quoted arguments, or use `shell: true` with arguments you have quoted yourself. Paths with spaces must work.

**Windows Terminal invocation.** Build one `wt` call per workspace: `wt -w new new-tab --title <name> -d <cwd> <shell> ... ; new-tab ...`. When spawning without a shell, each `;` separator is its own argv element. Check the current `wt` command-line documentation for the exact flags instead of trusting this line.

**Desktop shortcuts cannot rely on PATH.** A shortcut launched from the desktop gets a minimal environment; on macOS it will not include the nvm-managed `node`. `ws shortcut` must embed the absolute path of the running Node binary (`process.execPath`) and the absolute path of the `ws` entry script.

- Windows: a `.lnk` on the Desktop, created by running PowerShell with the `WScript.Shell` COM object. Set the window style to minimised so no console flashes. Locate the Desktop with `[Environment]::GetFolderPath('Desktop')`; it is often redirected to OneDrive.
- macOS: an executable `.command` file on `~/Desktop`.
- Linux: a `.desktop` file in `~/.local/share/applications/` and a copy in the directory reported by `xdg-user-dir DESKTOP`, marked executable.

A shortcut-launched run has no terminal for output. On failure, write the error to `~/.ws/last-error.log` and surface it with a native notification or dialog where one is cheaply available (`msg`/PowerShell on Windows, `osascript -e 'display dialog'` on macOS, `notify-send` on Linux). A shortcut that silently does nothing is the worst failure this tool can have.

**Editor fallback on macOS.** If the editor command is `code` and it is not on PATH, fall back to `open -a "Visual Studio Code" <path>`. For any other missing editor, fail validation with an instruction to install its shell command.

**Opening URLs and folders.** Windows: `cmd /c start "" <target>` (the empty title argument is required, otherwise a quoted target is taken as the title). macOS: `open`. Linux: `xdg-open`.

## 9. Errors and exit codes

- `0` success; `1` config or validation error; `2` usage error; `3` a launch action failed.
- A failing action does not abort the remaining ones. Report each failure at the end with the action and the reason.
- No stack traces in normal output. `WS_DEBUG=1` enables them.

## 10. Testing

The implementer can only run one OS, so correctness on the other two rests on the planner being pure.

- **Unit tests** for config: path expansion, per-OS resolution, unknown keys, prefix matching, all-errors-at-once validation.
- **Plan snapshot tests**: for a fixed sample config, assert the full plan (argv, cwd, script contents) for each of `win32`, `darwin`, `linux` and for every terminal adapter, with platform and detected tools injected. These run on any OS.
- **`ws add` tests** against fixture folders, including a check that comments in an existing config survive an append.
- **Merged mode test**: start two short-lived commands, assert prefixed output and that interrupting kills the children.
- **CI**: a GitHub Actions workflow running the test suite on `windows-latest`, `macos-latest` and `ubuntu-latest`.
- **Manual check on the build machine**: run a real workspace end to end and confirm windows, tabs, titles and a running command.

State in the final handover which platforms were exercised for real and which are covered only by snapshot tests.

## 11. Deliverables

- Source in `src/`, tests in `test/`, compiled output in `dist/` (ignored by git).
- `README.md`, written for a developer who has never seen the tool: what it does in two sentences, install, a 60-second quick start (`ws add`, `ws <name>`, `ws shortcut <name>`), the config reference, and a troubleshooting section built around `ws doctor`.
- `config.example.yaml` matching section 5.
- The CI workflow.

## 12. Acceptance criteria

1. On a clean machine: `npm install -g .`, then `ws add` inside a Node project and `ws <name>` opens the editor on that folder and a terminal tab running its dev script, with no manual config editing.
2. A workspace with two editor folders, three terminals and one URL launches completely from a single `ws <name>`, and `ws` itself exits within about two seconds (not counting `wait_for`).
3. After a launched command is stopped with Ctrl+C, its tab remains open with a working shell in the right directory.
4. A `run` command containing spaces, quotes, `;`, `&&` and `|` executes exactly as written.
5. A folder path containing spaces works for editor, terminal `cwd` and explorer.
6. `ws shortcut <name>` produces a desktop item that launches the workspace by double-click, with no terminal open beforehand.
7. With no supported terminal emulator available, `ws <name>` falls back to merged mode and says that it did.
8. A config with three separate mistakes reports all three in one run and launches nothing.
9. `ws <name> --dry-run` prints the full plan and has no side effects, including writing no launcher scripts.
10. The same `config.yaml`, using per-OS values, passes validation under all three platforms in tests.

## 13. Suggested build order

1. Config load, validation, per-OS resolution, `list`, `doctor`.
2. Planner and `--dry-run`, with snapshot tests for all three platforms.
3. Executor for editor, URLs, explorer, apps.
4. Launcher scripts and the terminal adapter for the build machine's OS; verify for real.
5. `merged` mode.
6. Remaining terminal adapters, covered by snapshot tests.
7. `ws add`, then the interactive picker.
8. `ws shortcut`.
9. README, example config, CI.
