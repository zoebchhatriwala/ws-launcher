# Security policy

## Supported versions

Security fixes go into the latest release. Please upgrade with `npm install -g ws-launcher@latest` before reporting.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through GitHub: go to the repository's **Security** tab, choose **Report a vulnerability**, and fill in the form. Include the `ws` version, your OS, steps to reproduce, and what an attacker gains.

You can expect an acknowledgement within a week. Once the issue is confirmed and fixed, the fix is released and you are credited in the release notes, unless you would rather not be.

## What ws trusts

`ws` exists to run commands, so it helps to be clear about what counts as a vulnerability.

- **Your config file is trusted.** `run`, `apps` and `editor` values in `~/.ws/config.yaml` (or `WS_CONFIG`) run with your user's permissions, by design. Anyone who can write that file can already run code as you.
- **Values must not escape their quoting.** A folder path, tab name or URL in the config must never be able to run a command it does not name. If a crafted path or name can make a terminal, `cmd.exe`, PowerShell, AppleScript or a `.desktop` file run something else, that *is* a vulnerability. Please report it.
- **`ws ai` never sends anything anywhere.** It only reads and writes your clipboard. The prompt it builds contains folder paths, marker file names and `package.json` scripts, never file contents, and it is printed for you to check before you paste it. An AI reply is validated before it is saved, and you are shown the result and asked first. Still, read the `run` commands in a reply before you accept it, as you would any command from the internet.
- **Generated files** in `~/.ws/run/` are rewritten on every launch, inside your home folder.
