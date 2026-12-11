# Contributing to ws

Thanks for helping. Bug reports, terminal adapters, docs fixes and ideas are all welcome.

## Reporting a bug

Open an issue using the bug report form, and include the output of `ws doctor`. It shows your OS, Node version, the terminal and shell `ws` detected, and every config problem, which answers most of the first questions. If a launch did the wrong thing, add `ws <name> --dry-run` too: it prints exactly what `ws` would run.

For security problems, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Development setup

You need Node.js 20 or later and git.

```sh
git clone https://github.com/zoebchhatriwala/ws-launcher.git
cd ws-launcher
npm install            # also builds dist/
npm test               # type-checks, then runs every test
npm link               # puts your working copy on PATH as `ws`
```

After `npm link`, run `npm run build` to pick up source changes. Point `WS_CONFIG` at a scratch file so you don't touch your real config:

```sh
WS_CONFIG=/tmp/ws-dev.yaml ws add --yes        # macOS / Linux
$env:WS_CONFIG = "$env:TEMP\ws-dev.yaml"       # Windows PowerShell
```

`ws <name> --dry-run` is the quickest way to see what a change does.

## How the code is organized

Read [docs/DESIGN.md](docs/DESIGN.md) before you change the planner, an adapter or the launcher scripts. Its "Hard parts" section lists the traps that the code works around.

| Folder | What it holds | Side effects? |
|---|---|---|
| `src/config` | Loading, validation, per-OS resolution, path expansion | none |
| `src/plan` | Turns a workspace into exact argv, cwd and file contents; terminal adapters; quoting | none |
| `src/exec` | Writes files, spawns processes, merged mode, waiting for ports | yes |
| `src/commands` | `add`, `ai`, `doctor`, `edit`, `shortcut` | yes |
| `src/main.ts` | Argument parsing and command dispatch | |
| `test/` | `node:test` tests and plan snapshots | |

Code in `config` and `plan` never touches the real machine. It gets everything through the `Host` interface (`src/host.ts`), so tests can plan for any OS with `fakeHost('win' | 'mac' | 'linux')`. Keep it that way. Code that needs the real filesystem or real processes belongs in `exec` or `commands`.

## Tests

```sh
npm test               # build the tests, then run them
npm run test:update    # accept intended changes to plan snapshots
```

Plan snapshots in `test/__snapshots__/` record the complete plan (argv, cwd and every generated script) for each OS and terminal adapter. If you change what `ws` launches, run `npm run test:update` and read the snapshot diff in your pull request as carefully as the code diff, because it is the actual behavior. In CI (`CI=true`), a missing snapshot is an error, not a silent write.

Some tests spawn real processes (merged mode, the built CLI). They are fast, but on Windows the process-tree test needs permission to run `taskkill`.

Every change should come with a test. For a bug fix, add a test that fails without the fix.

## Adding a terminal adapter

This is the contribution we most hope for. An adapter lives in `src/plan/terminals.ts` and implements:

```ts
interface Adapter {
  id: string;          // the value users put in settings.terminal
  os: OS;              // 'win' | 'mac' | 'linux'
  label: string;       // shown in output; add "(one window per terminal)" if it has no tabs
  tabs: boolean;       // whether all terminals open as tabs of one window
  detect(host: Host): boolean;
  plan(tabs: TabLaunch[], ctx: AdapterContext): { files: FileSpec[]; spawns: SpawnSpec[] };
}
```

Each `TabLaunch` already has a ready `argv` that runs a generated launcher script. **Never put the user's `run` command on the emulator's command line.** Only pass `t.argv`, `t.cwd` and `t.name`, quoted for whatever parses them. If the emulator takes a session or tabs file (kitty, konsole), write one to `ctx.runDir`.

Checklist:

1. Add the adapter object and append it to `ADAPTERS`. For Linux, the order in that list is the auto-detection order.
2. Add the id to `TERMINAL_IDS` in `src/config/types.ts`.
3. Mention it in the `terminal:` lists in `src/commands/ai.ts` (the AI prompt), `src/commands/template.ts` (the new-config header) and the `terminals` guide in `src/help.ts`, and in the README's Terminals table.
4. Add a row to `MATRIX` in `test/plan.test.ts` and run `npm run test:update` to create its snapshot.
5. Try it for real on that platform. Snapshots prove the plan is stable, not that the emulator accepts it. Say in the pull request what you tested by hand: tab titles, working folder, a command with quotes and `&&`, Ctrl+C leaving a working shell, and a folder with spaces.

The "terminal adapter registry" tests fail if you miss steps 2 to 4.

## Style

- TypeScript in strict mode, ES modules, Node built-ins only. The only runtime dependency is `yaml`. Please discuss new runtime dependencies in an issue first.
- Match the surrounding code: two-space indent, single quotes, semicolons, and comments that explain *why* rather than *what*.
- User-facing messages say what is wrong and what to do about it, name the config location (`workspaces.shop.terminals[1].cwd`), and never show a stack trace (`WsError` for expected errors).
- If you change user-visible behavior, update `README.md`, the built-in guides in `src/help.ts`, and `CHANGELOG.md` under "Unreleased".

## Pull requests

- Keep each pull request to one change, and explain the problem it solves.
- `npm test` must pass. CI runs it on Windows, macOS and Linux, on every supported Node version.
- Say which operating systems you tested on by hand.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
