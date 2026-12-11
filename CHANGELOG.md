# Changelog

Notable changes to ws are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Section shortcuts: `-e` (editor), `-t` (terminals), `-u` (URLs), `-x` (explorer), `-a` (apps), and `-o` as an alias for `--only`. Section shortcuts can be combined.

## [0.1.0]

The first public release.

### Added

- `ws <name>` opens a workspace: editor windows, terminal tabs running commands, URLs (optionally once a port opens), folders and apps.
- `ws add` detects dev servers, docker compose and virtualenvs in a folder and writes the workspace for you.
- `ws ai` builds a prompt for any AI chat, then checks the reply and merges it into your config, keeping your comments.
- `ws list`, an interactive picker, `ws edit`, `ws doctor`, `ws shortcut` (desktop icons on Windows, macOS and Linux) and built-in guides (`ws help <topic>`).
- `--dry-run`, `--only`, `--terminal` and `--tab`.
- Terminal adapters for Windows Terminal, conhost, iTerm2, Terminal.app, GNOME Terminal, Konsole, Xfce Terminal, kitty, WezTerm, Alacritty and x-terminal-emulator, plus merged mode for SSH and CI.
- One config file for every OS, through per-OS values.
- `NO_COLOR` and `FORCE_COLOR` support.

[Unreleased]: https://github.com/zoebchhatriwala/ws-launcher/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/zoebchhatriwala/ws-launcher/releases/tag/v0.1.0
