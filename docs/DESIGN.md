# Design notes

This document explains why `ws` is built the way it is. Read it before changing the planner, a terminal adapter or the launcher scripts. Most of the code is simple. The difficult parts are listed under [Hard parts](#hard-parts), and each one was a real failure mode.

## The problem

Developers who work across many repositories repeat the same setup each time they start on a project. They open two or three folders in the editor, open several terminals, `cd` into each one, activate environments, start dev servers and open a browser tab. Switching projects means doing it all again.

`ws` makes that one action. You describe a workspace once, and then `ws shop`, or a double-click on a desktop icon, opens the editor windows, the terminals with their commands running, and the URLs and apps.

It is a general-purpose tool. It makes no assumptions about where repositories live, how they are named, which editor, terminal, shell or language stack is in use, or which OS it runs on. Everything of that kind comes from the config file or from detection.

### Principles

- **Easy to use is a requirement.** Adding a project takes one command (`ws add`) and no YAML knowledge. Launching needs no flags. Every error message says what is wrong and what to do about it.
- **One config file works on every OS.** Any string can be a per-OS map, so the same `config.yaml` can be synced across Windows, macOS and Linux machines.
- **Nothing half-launches.** All config problems are collected and reported together before anything starts.
- **Few dependencies.** The only runtime dependency is `yaml`. There is no CLI framework, because the command surface is small. Prompts use `node:readline`, and tests use `node:test`.

### Non-goals (for now)

- Stopping or closing a workspace. Once a terminal is open, it belongs to the terminal emulator.
- Restoring window positions, layouts or split panes.
- A GUI or tray app. Desktop shortcuts cover "one click".
- Detecting that a workspace is already open.
- tmux, WSL and remote targets. The adapter interface is open enough to add these later.

## Architecture

There are three layers. Keeping them separate is what lets one machine test all three operating systems.

```
config/   load, validate, resolve per-OS values and paths     pure; platform is a parameter
plan/     resolved workspace -> Plan (exact argv, files)        pure; platform + tools injected
exec/     write files, spawn processes                          the only side effects
```

1. **Config** (`src/config`) parses YAML, validates it and resolves it for one OS. It reports every problem with its location (`workspaces.shop.terminals[1].cwd`) and a "did you mean" suggestion where one fits.
2. **Planner** (`src/plan`) turns a resolved workspace into a `Plan`: an ordered list of actions, each with the exact `{ command, args, cwd }` to spawn and the files to write first. `--dry-run` prints this plan.
3. **Executor** (`src/exec`) writes the files and spawns the processes.

Everything the first two layers need to know about the machine comes through the `Host` interface (`src/host.ts`): OS, home folder, environment, `which`, and file existence. Tests use `fakeHost()` to plan for Windows, macOS and Linux on any machine.

Actions run in this order: apps, editor, terminals, explorer, urls. URLs go last because `wait_for` usually waits for a server that a terminal just started. Waiting for a port does not block the other actions.

### Terminal adapters

An adapter (`src/plan/terminals.ts`) has an `id`, a `detect(host)` check, and a `plan(tabs, ctx)` function that returns the files and spawns needed to open the tabs.

| OS | Adapters, in auto-detection order |
|---|---|
| Windows | `wt` (Windows Terminal), `conhost` (`start`, one window per terminal) |
| macOS | `iterm` (if iTerm2 is installed), `terminal-app` |
| Linux | `$TERMINAL`, then the running desktop's own terminal, then `gnome-terminal`, `konsole`, `xfce4-terminal`, `kitty`, `wezterm`, `alacritty`, `x-terminal-emulator` |
| all | `merged` (final fallback) |

Where the emulator supports it, all terminals of a workspace open as tabs in one new window, each titled with the terminal's `name`. Otherwise each terminal gets its own window. Faking tabs with keystroke-injection AppleScript is not allowed, because it needs accessibility permission and fails in confusing ways.

To add an adapter, see [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-terminal-adapter).

### Merged mode

Merged mode runs each terminal's `run` command as a child process of `ws`, in the current terminal, and prefixes every output line with a colored `[name]`. Ctrl+C stops every child and its whole process tree. On Windows this takes `taskkill /T /F`, because a plain kill leaves `npm`'s grandchildren running. On POSIX each child leads its own process group, which is signalled as a whole.

Merged mode does not depend on any terminal emulator. That makes it the path that always works: on any machine, over SSH and in CI. It is chosen automatically when no adapter is detected, over SSH, and on Linux without a display. It always says so when it does.

## Hard parts

A straightforward implementation breaks in each of these places. Treat them as requirements when changing the code.

### Never pass the user's command through terminal-emulator arguments

Quoting rules differ for every emulator and every shell, and `wt` treats `;` as its own subcommand separator. So for each terminal, `ws` writes a launcher script to `~/.ws/run/<workspace>/<terminal>.<ext>` and has the emulator run that file. The script sets the tab title, changes to `cwd`, runs the command, and leaves the user in a live shell.

- **PowerShell:** a `.ps1` file (with a UTF-8 BOM, which Windows PowerShell 5.1 needs to read non-ASCII), run as `powershell -NoExit -ExecutionPolicy Bypass -File <script>`.
- **cmd:** a `.cmd` file run as `cmd /k <script>`.
- **bash:** a generated rcfile that sources `~/.bashrc`, then `cd`s and runs the command. It is started as `bash --rcfile <file> -i`. The command is also added to history, so pressing Up re-runs it.
- **zsh:** a generated `ZDOTDIR` whose `.zshenv` and `.zshrc` load the user's own files first. The command is added to history.
- **fish:** `fish -C 'source <file>'`.
- **Other shells:** run the command with `$SHELL -i -c`, then `exec $SHELL -i`.

The only things that appear on an emulator's command line are paths that `ws` generated itself.

### Tools installed through shell rc files must be found

`nvm`, `pyenv`, `conda`, `asdf` and similar tools put themselves on PATH from `.zshrc` or `.bashrc`, which a non-interactive script does not read. On macOS and Linux the command therefore runs inside the user's interactive shell, with their rc files loaded. When `$SHELL` is fish or nushell, the user writes `run` in that shell's syntax, and `ws` still runs it with `$SHELL`.

### Terminal windows must outlive `ws`

Emulators and apps are spawned detached, with stdio ignored, and then `unref()`ed. `ws` exits right away, and closing the terminal that ran `ws` does not kill the windows it launched. Merged mode is the exception, because there `ws` is the parent on purpose.

### Spawning `.cmd` shims on Windows

On Windows, `code` is `code.cmd`. Since Node's fix for CVE-2024-27980, `spawn('code.cmd')` without a shell throws `EINVAL`. So `ws` resolves the editor to a full path and, for `.cmd` and `.bat` files, spawns it through `cmd.exe /d /s /c "..."` with every argument double-quoted (`cmdQuote`). Paths with spaces must work.

### Anything cmd.exe parses must quote its metacharacters

`&`, `|`, `<`, `>`, `^`, `(` and `)` are literal to cmd.exe only inside double quotes. Any argument placed on a command line that cmd parses (the `start` line in the conhost adapter, `start "" <url>` for URLs) must be quoted with `cmdArg` or `cmdQuote`, not just "quoted if it has spaces". Otherwise a folder such as `C:\code\R&D` is split at `&`, and the rest runs as a second command.

### Windows Terminal invocation

There is one `wt` call per workspace: `wt -w new new-tab --title <name> -d <cwd> <shell> ... ; new-tab ...`. When spawning without a shell, each `;` separator is its own argv element, and a literal `;` inside an argument is escaped as `\;`.

### Desktop shortcuts cannot rely on PATH

A shortcut launched from the desktop gets a minimal environment. On macOS that does not include an nvm-managed `node`. So `ws shortcut` embeds the absolute path of the running Node binary (`process.execPath`) and of the `ws` entry script.

- **Windows:** a `.lnk` file created through the `WScript.Shell` COM object, with its window style set to minimized. The Desktop is located with `[Environment]::GetFolderPath('Desktop')`, because it is often redirected to OneDrive.
- **macOS:** an executable `.command` file on `~/Desktop`.
- **Linux:** a `.desktop` file in `~/.local/share/applications/`, plus a copy in `xdg-user-dir DESKTOP`, marked executable and trusted.

A run started from a shortcut has no terminal to show output in. On failure, `ws` writes the transcript to `~/.ws/last-error.log` and shows a native dialog or notification. A shortcut that silently does nothing is the worst failure this tool can have.

### Opening URLs and folders

- **Windows:** `cmd /c start "" <target>`. The empty title argument is required, or a quoted target is taken as the window title.
- **macOS:** `open`.
- **Linux:** `xdg-open`.

If the editor is `code` and it is not on PATH on macOS, `ws` falls back to `open -a "Visual Studio Code"`.

## `ws ai`

`ws ai` lets any AI chat write the config, with no API key and no network access from `ws` itself. It builds a prompt that contains the config format, the user's machine (OS, shell, terminal, editors), the projects it found by scanning folders (only paths, marker file names and `package.json` scripts, never file contents), the current config and the request. The user pastes the prompt into a chat and copies the reply back. `ws` parses the reply and runs the same checks as a launch. It then shows the result and merges it through the `yaml` Document API, so comments survive. If the reply has problems, a fix request goes on the clipboard.

## Errors and exit codes

| Code | Meaning |
|---|---|
| `0` | success |
| `1` | config or validation problem |
| `2` | usage error |
| `3` | a launch action failed |

A failing action does not stop the others. Each failure is reported at the end. Normal output never shows a stack trace. `WS_DEBUG=1` turns them on.

## Behavior guarantees

These are checked by tests where possible. Changes must keep them true.

1. `ws add` inside a Node project, then `ws <name>`, opens the editor on that folder and a terminal running its dev script, with no manual config editing.
2. `ws` exits within about two seconds of launching (not counting `wait_for`).
3. After a launched command is stopped with Ctrl+C, its tab stays open with a working shell in the right folder.
4. A `run` command containing spaces, quotes, `;`, `&&` and `|` runs exactly as written.
5. Folder paths containing spaces and cmd metacharacters work for the editor, terminal `cwd` and explorer.
6. `ws shortcut <name>` produces a desktop item that launches the workspace on double-click, with no terminal open beforehand.
7. With no supported terminal emulator, `ws` falls back to merged mode and says so.
8. A config with several mistakes reports all of them in one run and launches nothing.
9. `--dry-run` prints the full plan and has no side effects. It does not even write launcher scripts.
10. The same `config.yaml`, using per-OS values, passes validation on all three platforms.

## Testing strategy

Correctness on all three operating systems depends on the planner being pure:

- **Unit tests** cover config handling: path expansion, per-OS resolution, unknown keys, prefix matching, and reporting every error at once.
- **Plan snapshot tests** (`test/__snapshots__/`) record the full plan, including argv, cwd and script contents, for every OS and terminal adapter. They run on any machine.
- **`ws add` tests** run against fixture folders, including a check that comments in an existing config survive.
- **Merged-mode tests** start real child processes and check prefixed output and process-tree cleanup.
- **CLI tests** run the built `ws` binary end to end with `--dry-run`.
- **CI** runs everything on Windows, macOS and Linux.

Snapshot tests cannot prove that a real emulator accepts the arguments. When you change an adapter, try it on that platform and say in the pull request what you tested by hand.
