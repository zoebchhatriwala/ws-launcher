# ws

[![CI](https://github.com/zoebchhatriwala/ws-launcher/actions/workflows/ci.yml/badge.svg)](https://github.com/zoebchhatriwala/ws-launcher/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/ws-launcher)](https://www.npmjs.com/package/ws-launcher)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`ws` opens a whole development workspace with one command: your editor windows, terminal tabs already running your dev servers, and the browser tabs and apps you need. You describe each project once in a config file. After that, `ws shop` (or a double-click on a desktop icon) brings it all up on Windows, macOS or Linux.

```
$ ws shop
Launching shop
  > open ~/code/shop/api in code
  > open ~/code/shop/web in code
  > open 3 terminals in Windows Terminal (api, web, shell)
  waiting for localhost:3000 before opening http://localhost:3000
  > open http://localhost:3000
```

- **Zero setup for common projects.** `ws add` detects dev scripts, docker compose and virtualenvs, or `ws ai` lets any AI chat write the config for you.
- **Your real shell.** Commands run with your `.zshrc`, `.bashrc` or PowerShell profile loaded, so nvm, pyenv and conda work. When a command stops, its tab stays open at a prompt.
- **One config for every machine.** Per-OS values let the same file drive Windows, macOS and Linux.
- **Nothing half-launches.** Every config mistake is reported at once, with "did you mean", before anything opens. `--dry-run` shows exactly what would run.
- **Works without a GUI.** Over SSH or in CI, terminals run in the current window with prefixed output.

## Install

Requires Node.js 20 or later.

```sh
npm install -g ws-launcher
```

This installs the `ws` command. To install from a clone of this repository instead, run `npm install -g .` in it.

## Quick start

```sh
cd ~/code/shop          # any project folder
ws add                  # detects dev servers, docker compose, virtualenvs; asks for a name
ws shop                 # opens the editor and terminals
ws shortcut shop        # optional: a desktop icon that does the same on double-click
```

`ws add` looks at the folder and its immediate subfolders and proposes:

| It finds | It proposes |
|---|---|
| `package.json` with a `dev` (or `start`) script | a terminal running `npm run dev` (or pnpm/yarn/bun, from the lockfile) |
| `docker-compose.yml` / `compose.yaml` | a terminal running `docker compose up` |
| `.venv` or `venv` | a terminal with the virtualenv activated |
| any other project (`Cargo.toml`, `go.mod`, `.git`, ...) | a plain shell in that folder |

It shows the result and asks before writing. `ws add --yes` skips the questions.

## Set up with AI

Let any AI chat you already use (ChatGPT, Claude, Copilot, Gemini and so on) write the config. There's no API key or account setup in ws.

```sh
ws ai "open the shop frontend and api, run both dev servers, open the browser when the frontend is up"
```

1. ws scans for projects in `settings.root`, or the current folder; change it with `--in <folder>`. It builds a prompt containing the config format, your projects and their scripts, your current config and your request. It prints the prompt and copies it to your clipboard.
2. Paste the prompt into your AI chat.
3. Copy the AI's whole reply, then press Enter in the terminal.
4. ws reads the reply from the clipboard and runs the same checks as `ws doctor`. It shows you the result and saves it when you say yes. If the reply has mistakes, such as a folder that doesn't exist, ws puts a fix request on your clipboard. Paste it into the same chat and repeat step 3.

Workspaces in the reply are added or replaced. All others are kept, along with the comments in your config. To apply a reply you copied earlier, run `ws ai --paste`.

**What goes into the prompt:**
- your request and your current ws config
- the names of your OS, editor, terminal and shell
- for each project folder found: its path, which marker files exist (such as `package.json` or `.venv`), and its `package.json` scripts

The prompt is printed before you paste it anywhere, so you can check it first.

## Commands

| Command | What it does |
|---|---|
| `ws` | Pick a workspace from a numbered list. |
| `ws <name> [<name>...]` | Open one or more workspaces. A unique prefix is enough: `ws sh` for `shop`. |
| `ws list` | List workspaces. |
| `ws add [folder]` | Create a workspace from a folder (default: the current one). `--name`, `--yes`. |
| `ws ai ["request"]` | Make a prompt for any AI chat, then check and save its reply. `--in`, `--paste`, `--yes`. |
| `ws help [topic]` | Built-in guides: `start`, `config`, `terminals`, `editors`, `examples`, `shortcuts`, `ai`, `troubleshooting`. `ws <command> --help` opens the matching guide. |
| `ws edit` | Open the config file in your editor (creates a commented template if there is none). |
| `ws shortcut <name>` | Put a double-click shortcut on the desktop. |
| `ws doctor` | Show what ws detected and check the config. Start here when something is wrong. |

Options when opening a workspace:

- `--dry-run` prints every file that would be written and every process that would start, with exact arguments, and does nothing.
- `--only editor,terminals,urls,explorer,apps` (or `-o`) runs only some sections.
- Shortcuts: `-e` editor, `-t` terminals, `-u` URLs, `-x` explorer, `-a` apps. For example, `ws shop -e` opens only the editor; `ws shop -e -t` opens the editor and terminals. Shortcuts combine with each other and with `--only`, in any order.
- `--terminal <id>` uses a different terminal for this run, e.g. `--terminal merged`.
- `--tab <name>` runs only the terminal entry with that exact name. Repeat it to select several tabs. It defaults to the terminals section; add `--only editor,terminals` to open the editor too.

## Config

One file holds every workspace: `~/.ws/config.yaml` (on Windows `%USERPROFILE%\.ws\config.yaml`). Set `WS_CONFIG` to use another path. [`config.example.yaml`](config.example.yaml) is a complete example.

```yaml
version: 1

settings:
  root: ~/code            # relative paths below resolve against this
  editor: code            # any command that opens a folder: code, cursor, zed, idea, subl ...
  terminal: auto          # auto, merged, or a terminal id (below)

workspaces:
  shop:
    description: Shop web stack
    editor:                       # folders to open in the editor, one window each
      - shop/api
      - shop/web
    terminals:
      - name: api
        cwd: shop/api
        run:
          win: .\.venv\Scripts\Activate.ps1; uvicorn main:app --reload
          default: source .venv/bin/activate && uvicorn main:app --reload
      - name: web
        cwd: shop/web
        run: npm run dev
      - name: shell               # no run: just a shell in that folder
        cwd: shop/api
    urls:
      - url: http://localhost:3000
        wait_for: localhost:3000  # open once the dev server accepts connections
    explorer:                     # folders to show in the file manager
      - shop/docs
    apps:                         # other programs to start
      - win: '"C:\Program Files\Docker\Docker\Docker Desktop.exe"'
        mac: open -a Docker
```

### Reference

**settings**

| Key | Default | Meaning |
|---|---|---|
| `root` | none | Base folder for relative paths. Without it, paths must be absolute or start with `~`. |
| `editor` | `code` | Command that opens a folder. May include arguments, e.g. `code -n`. |
| `terminal` | `auto` | Which terminal to use. See [Terminals](#terminals). |
| `shell` | OS default | Shell for terminals. Windows: `powershell`, `pwsh` or `cmd` (default: `pwsh` if installed, else `powershell`). macOS/Linux: a shell name or path (default: `$SHELL`). |

**workspaces.&lt;name&gt;**: every section is optional. Names use letters, digits, `.`, `_` and `-`.

| Key | Meaning |
|---|---|
| `description` | Shown in `ws list` and the picker. |
| `open_with` | Editor command for this workspace's folders, used instead of `settings.editor`. |
| `editor` | Folders to open in the editor, one window each. An entry can be `{path, open_with}` to use a different editor for that one folder. |
| `terminals` | List of `{name, cwd, run, shell}`. `cwd` is required. `name` (the tab title) defaults to the folder name. Without `run`, you get a plain shell. `shell` overrides the default for this terminal. |
| `urls` | Either a URL string, or `{url, wait_for, timeout}`. `wait_for` is `host:port` or just a port; the URL opens once that port accepts connections, or after `timeout` seconds (default 60). |
| `explorer` | Folders to open in Explorer / Finder / the file manager. |
| `apps` | Commands to start in the background, run through `cmd` on Windows and `/bin/sh` elsewhere. |

**Paths** accept `~`, `$VAR`, `${VAR}` and `%VAR%`, and both `/` and `\` on every OS.

**Per-OS values.** Any string can be a map with keys `win`, `mac`, `linux` and `default`. The current OS's key wins, then `default`. If neither exists, or the value is `null`, the item is skipped on that OS, and `--dry-run` says so. This lets one config file work on every machine you use.

**Mistakes are caught before anything opens.** Unknown keys (with "did you mean"), missing folders and wrong types are all reported together, and nothing launches until they are fixed.

## Terminals

With `terminal: auto`, ws picks the first available:

| OS | Order | Tabs in one window? |
|---|---|---|
| Windows | `wt` (Windows Terminal), `conhost` | wt: yes; conhost: one window each |
| macOS | `iterm` (iTerm2), `terminal-app` | iTerm2: yes; Terminal.app: one window each |
| Linux | `$TERMINAL`, then your desktop's own terminal, then `gnome-terminal`, `konsole`, `xfce4-terminal`, `kitty`, `wezterm`, `alacritty`, `x-terminal-emulator` | gnome-terminal, konsole, xfce4-terminal, kitty: yes; others: one window each |

Select terminal entries by their configured `name`:

```sh
ws shop --tab api                       # only the api terminal
ws shop --tab api --tab web              # selected terminals, in config order
ws shop --tab api --terminal merged      # run api in the current window
ws shop --tab api --only editor,terminals # also open the editor
```

Names must match exactly. Quote names that contain spaces. Unknown names are reported before anything launches. `--terminal` chooses the terminal application, and `--tab` selects entries from the workspace's `terminals` list. With `--tab` or `--only`, ws checks only the folders that the selected tabs and sections use.

How a terminal runs your command:

- **It is the shell you would get anyway.** Your `.bashrc`, `.zshrc`, `config.fish` or PowerShell profile is loaded, so tools installed through them (nvm, pyenv, conda, asdf) work.
- **The tab stays open.** When the command exits or you press Ctrl+C, you are left at a prompt in that folder. Press Up to run the command again (bash and zsh).
- **Your command is used exactly as written.** ws puts it in a small script under `~/.ws/run/` and never passes it through the terminal's own command line, so quotes, `;`, `&&` and `|` are not mangled. Write `run` in your shell's syntax: PowerShell on Windows by default, cmd if you set `shell: cmd`, and whatever `$SHELL` is elsewhere.

### Merged mode

`terminal: merged`, or `--terminal merged`, runs every terminal's command inside the window you typed `ws` in, with each line prefixed by its name:

```
[api] INFO:     Uvicorn running on http://127.0.0.1:8000
[web] VITE v5.4.0  ready in 312 ms
```

Ctrl+C stops all of them, including child processes. Merged mode needs no terminal emulator, so it also works over SSH and in CI. ws switches to it automatically when no supported terminal is found, over SSH, and on Linux without a display, and it tells you when it does. Terminals without a `run` command are skipped in this mode.

## Desktop shortcuts

`ws shortcut shop` creates:

- **Windows**: `shop (ws).lnk` on the Desktop (OneDrive-redirected desktops work). It runs minimised.
- **macOS**: `shop (ws).command` on the Desktop. The first run asks for permission to control Terminal or iTerm2.
- **Linux**: `ws-shop.desktop` in `~/.local/share/applications/` and on the desktop folder.

The shortcut contains the absolute paths of `node` and ws, because programs started from the desktop do not get your shell's PATH. Run `ws shortcut` again if you move or reinstall Node or ws.

If a shortcut launch fails, ws shows a dialog (or a notification on Linux) and writes the details to `~/.ws/last-error.log`.

## Troubleshooting

Run `ws doctor` first. It shows the config path, OS, editor, the terminal ws will use and which ones it found, the shell, and every problem in the config, including folders that do not exist on this machine.

| Symptom | Fix |
|---|---|
| `editor "code" was not found on PATH` | In VS Code, run **Shell Command: Install 'code' command in PATH** from the command palette, or set `settings.editor` to your editor's command. On macOS, ws falls back to opening VS Code with `open -a`. |
| Terminals open but the command is "not found" | Check that it works in a fresh terminal of the same shell. If it only works in a login shell, move the PATH setup from `.zprofile` / `.bash_profile` to `.zshrc` / `.bashrc`. |
| `terminal "kitty" was not found` | Install it, or set `terminal: auto`. |
| Terminals run in the current window instead of opening | ws found no terminal emulator, or you are on SSH. `ws doctor` shows the reason. Set `terminal:` explicitly to override. |
| macOS: nothing opens from a shortcut | Allow the automation prompt, or enable it in System Settings, Privacy & Security, Automation. |
| GNOME: the desktop icon will not launch | Right-click it and choose **Allow Launching**. |
| See exactly what ws runs | `ws <name> --dry-run`. Set `WS_DEBUG=1` for stack traces. |

Exit codes: `0` success, `1` config problem, `2` usage error, `3` something failed to launch. A failed action does not stop the others. Failures are listed at the end.

### Environment variables

| Variable | Effect |
|---|---|
| `WS_CONFIG` | Path of the config file, instead of `~/.ws/config.yaml`. |
| `WS_DEBUG` | Set to `1` to print stack traces for unexpected errors. |
| `NO_COLOR` | Turns colored output off. |
| `FORCE_COLOR` | Turns colored output on, even when it is not a terminal (`0` turns it off). |

## What ws does not do (yet)

- Close or stop a workspace. Terminals belong to the terminal app once opened.
- Restore window positions or split panes.
- Notice that a workspace is already open. Running it twice opens it twice.
- tmux, WSL or remote targets.

Ideas and pull requests for these are welcome. See [Contributing](#contributing).

## Security

ws runs the commands in your config file with your permissions. That is its job, so treat the config like a shell script, and read any `run` commands an AI suggests before you save them. `ws ai` never sends anything over the network: it only uses your clipboard. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Contributing

Bug reports and pull requests are welcome, especially new terminal adapters. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and a step-by-step guide to adding a terminal, and [docs/DESIGN.md](docs/DESIGN.md) explains how ws works and why.

```sh
npm install
npm test               # type-check, then unit, snapshot and CLI tests
npm link               # put your working copy on PATH as `ws`
```

## License

[MIT](LICENSE)
