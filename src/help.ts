/** Built-in guides, shown with "ws help <topic>". Kept under 80 columns. */

export interface Guide {
  title: string;
  body: string;
}

export const GUIDES: Record<string, Guide> = {
  start: {
    title: 'Getting started',
    body: `
ws opens a whole workspace with one command: editor windows, terminal tabs
running your dev servers, URLs and apps. You describe each workspace once.

1. Add a workspace (pick one way)
   cd ~/code/shop && ws add        detect projects in this folder
   ws ai "frontend and backend of shop, run both dev servers"
                                   get a prompt for any AI chat that
                                   writes it for you (ws help ai)
   ws edit                         write it by hand (see: ws help config)

2. Open it
   ws shop                         by name
   ws sh                           a unique prefix is enough
   ws                              pick from a numbered list
   ws shop blog                    several at once

3. Make it one click (optional)
   ws shortcut shop                puts an icon on your desktop

4. Check before running
   ws shop --dry-run               shows every window and command, runs nothing
   ws doctor                       shows what ws detected, checks the config

The config lives in ~/.ws/config.yaml
(on Windows: %USERPROFILE%\\.ws\\config.yaml).
Next: ws help config, ws help examples`,
  },

  config: {
    title: 'The config file',
    body: `
File: ~/.ws/config.yaml (override with the WS_CONFIG environment variable).
Open it with: ws edit. Check it with: ws doctor.

  version: 1
  settings:
    root: ~/code          base folder for relative paths (optional)
    editor: code          command that opens a folder
    terminal: auto        auto, merged, or a terminal id (ws help terminals)
    shell: pwsh           Windows: powershell | pwsh | cmd
                          macOS/Linux: zsh, bash, fish, or a path
  workspaces:
    shop:                 name: letters, digits, . _ - (used as "ws shop")
      description: ...    shown in "ws list" and the picker
      open_with: cursor   editor for this workspace (default: settings.editor)
      editor:             folders, each opens in its own editor window
        - shop/api
        - { path: shop/ml, open_with: pycharm }    this folder only
      terminals:          each becomes a terminal tab
        - name: api       tab title (default: the folder name)
          cwd: shop/api   folder the terminal starts in (required)
          run: npm run dev   command to run (optional: none = plain shell)
          shell: cmd      this terminal's shell (optional)
      urls:               opened in your browser
        - http://localhost:5173
        - url: http://localhost:3000
          wait_for: 3000      open once this port answers
          timeout: 90         seconds to wait (default 60)
      explorer:           folders to show in Explorer/Finder/file manager
        - shop/docs
      apps:               any other command, started in the background
        - open -a Docker

Every section of a workspace is optional.

PATHS
  ~/x, $VAR, \${VAR} and %VAR% are expanded. / and \\ both work everywhere.
  Relative paths need settings.root. Paths inside "run" and "apps" are
  passed to the shell as they are: use full paths there.

PER-OS VALUES
  Any value can differ by OS, so one file works on all your machines:
    run:
      win: .\\.venv\\Scripts\\Activate.ps1; uvicorn main:app
      default: . .venv/bin/activate && uvicorn main:app
  Keys: win, mac, linux, default. The current OS wins, then default.
  No match (or null) skips that item on this OS.

MISTAKES
  Typos, missing folders and wrong types are all reported at once, and
  nothing opens until they are fixed. Run: ws doctor`,
  },

  terminals: {
    title: 'Terminals',
    body: `
settings.terminal: auto picks the first one installed:
  Windows   wt (Windows Terminal, tabs), conhost (one window each)
  macOS     iterm (iTerm2, tabs), terminal-app (one window each)
  Linux     $TERMINAL, your desktop's terminal, then gnome-terminal,
            konsole, xfce4-terminal, kitty (tabs), wezterm, alacritty,
            x-terminal-emulator (one window each)
Force one: terminal: kitty   or for one run: ws shop --terminal kitty

SELECT NAMED TABS
  ws shop --tab api                  run only the tab named api
  ws shop --tab api --tab web         select several, in config order
  ws shop --tab api --terminal merged run the selected tab here
  Names must match exactly; quote names that contain spaces.
  --tab opens only terminals by default. To include the editor too:
  ws shop --tab api --only editor,terminals
  --terminal chooses the terminal application; --tab selects entries.

HOW "run" IS RUN
  - In your normal shell, with your profile/rc file loaded, so nvm, pyenv,
    conda and friends work.
  - Exactly as written: quotes, ; && | are safe. Use your shell's syntax:
    PowerShell on Windows (cmd if shell: cmd), $SHELL elsewhere.
  - When it ends or you press Ctrl+C, the tab stays open at a prompt in
    that folder. Press Up to run it again (bash, zsh).

MERGED MODE
  terminal: merged  (or --terminal merged) runs every "run" command inside
  the window you typed ws in, each line prefixed with its name:
    [api] Uvicorn running on http://127.0.0.1:8000
    [web] VITE ready in 312 ms
  Ctrl+C stops all of them. Works over SSH and in CI. ws switches to it by
  itself when no terminal app is found, and says so.`,
  },

  editors: {
    title: 'Editors, IDEs and folders',
    body: `
ONE EDITOR FOR EVERYTHING
  settings:
    editor: cursor            code, cursor, codium, zed, subl, idea,
                              pycharm, webstorm ... anything that takes a
                              folder path
  Not on PATH? Use the full path, quoted:
    editor: '"C:\\Program Files\\JetBrains\\IntelliJ IDEA\\bin\\idea64.exe"'
  Extra arguments are fine:  editor: code --new-window
  Different command per OS:  editor: { win: code, mac: cursor }

A DIFFERENT EDITOR FOR ONE WORKSPACE
    shop:
      open_with: cursor           all of this workspace's editor folders
      editor:
        - ~/code/shop

A DIFFERENT EDITOR FOR ONE FOLDER
    shop:
      editor:
        - ~/code/shop/web                         settings.editor
        - path: ~/code/shop/api
          open_with: pycharm                      just this folder
  Which wins: the folder's open_with, then the workspace's open_with,
  then settings.editor. open_with takes the same values as editor.

ANY OTHER PROGRAM
  apps runs any command (give full paths there):
    apps:
      - open -a "Android Studio" ~/code/shop/mobile     (macOS)

OPEN FOLDERS IN THE FILE MANAGER
    explorer:
      - shop/docs
      - ~/Downloads

VS CODE NOT FOUND?
  In VS Code run "Shell Command: Install 'code' command in PATH".
  On macOS ws falls back to: open -a "Visual Studio Code" <folder>`,
  },

  examples: {
    title: 'Examples',
    body: `
FRONTEND + BACKEND, ONE WINDOW EACH, BROWSER WHEN READY
  shop:
    editor: [shop/web, shop/api]
    terminals:
      - { name: web, cwd: shop/web, run: npm run dev }
      - { name: api, cwd: shop/api, run: npm run start:dev }
    urls:
      - { url: http://localhost:5173, wait_for: 5173 }

PYTHON API WITH A VIRTUALENV (WORKS ON EVERY OS)
  api:
    editor: [api]
    terminals:
      - name: server
        cwd: api
        run:
          win: .\\.venv\\Scripts\\Activate.ps1; uvicorn main:app --reload
          default: . .venv/bin/activate && uvicorn main:app --reload
      - name: shell
        cwd: api
        run:
          win: .\\.venv\\Scripts\\Activate.ps1
          default: . .venv/bin/activate

DOCKER FIRST, THEN THE APP
  stack:
    apps:
      - { win: '"C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"',
          mac: open -a Docker }
    terminals:
      - { name: db, cwd: stack, run: docker compose up db }
      - { name: app, cwd: stack, run: npm run dev }

JUST OPEN FOLDERS, NO SERVERS
  notes:
    editor: [notes]
    explorer: [notes/attachments]

ONLY SOME PARTS
  ws shop -e                       editor only
  ws shop -t                       terminals only
  ws shop -e -t                    editor and terminals
  ws shop -u                       URLs only
  ws shop -x                       file manager only
  ws shop -a                       apps only
  ws shop -o editor,urls           short form of --only
  ws shop --only terminals          servers only, no editor or browser
  ws shop --only editor,urls
  ws shop --tab api                 just the api terminal
  ws shop --tab api --tab web       api and web terminals
  ws shop --tab api -e -t           editor and the api terminal
  Shortcuts combine with each other and with --only, in any order.`,
  },

  shortcuts: {
    title: 'Desktop shortcuts',
    body: `
  ws shortcut shop

  Windows  "shop (ws).lnk" on your Desktop (OneDrive desktops work).
  macOS    "shop (ws).command" on your Desktop. The first run asks to
           control Terminal/iTerm2: allow it once.
  Linux    ws-shop.desktop in ~/.local/share/applications and on the
           desktop. GNOME: right-click > Allow Launching.

The shortcut stores full paths to node and ws, because the desktop does
not use your shell's PATH. After moving or reinstalling Node or ws, run
"ws shortcut <name>" again.

If a shortcut launch fails you get a dialog, and details are saved to
~/.ws/last-error.log.`,
  },

  ai: {
    title: 'AI setup (ws ai)',
    body: `
Let any AI chat (ChatGPT, Claude, Copilot, Gemini ...) write your config.
No API key or account setup in ws.

  ws ai "open the shop frontend and api, run both dev servers"

1. ws looks at your project folders and builds a prompt with your request,
   your projects and your current config. It prints it and copies it to
   your clipboard.
2. Paste it into your AI chat.
3. Copy the AI's whole reply, go back to the terminal, press Enter.
4. ws checks the reply (same checks as "ws doctor"), shows it, and saves
   it when you say yes. If the reply has mistakes, ws puts a fix request
   on your clipboard: paste it into the same chat and repeat step 3.

More examples
  ws ai "add a terminal running docker compose to shop"
  ws ai "use IntelliJ for the api folder of shop"
  ws ai                    asks what you want first

Options
  --in <folder>   folder to scan for projects (default: settings.root,
                  else the current folder)
  --paste         skip the prompt: read a reply from the clipboard now
  --yes           save without asking

The reply only needs a yaml code block like:
  workspaces:
    shop:
      editor: [~/code/shop]
Workspaces in the reply are added or replaced; all others are kept, and so
are the comments in your config.

WHAT GOES INTO THE PROMPT
  Your request and config, your OS/editor/terminal/shell names, and for
  each project folder found: its path, which marker files exist
  (package.json, .venv ...) and its package.json scripts. Read the prompt
  before pasting it if your folder names are private.`,
  },

  troubleshooting: {
    title: 'Troubleshooting',
    body: `
Start with:  ws doctor            what ws detected + every config problem
Then:        ws <name> --dry-run  every command ws would run, exactly

  editor "code" was not found
      VS Code: "Shell Command: Install 'code' command in PATH", or set
      settings.editor (ws help editors).
  command "not found" inside a terminal
      Check it works in a new terminal of the same shell. If it needs a
      login shell, move PATH setup from .zprofile/.bash_profile to
      .zshrc/.bashrc.
  terminals run in this window instead of opening
      No terminal app found, SSH, or no display. ws doctor shows why; set
      settings.terminal to force one.
  terminal "kitty" was not found
      Install it or set terminal: auto.
  a URL opens before the server is ready
      Add wait_for: <port> to it.
  shortcut does nothing (macOS)
      System Settings > Privacy & Security > Automation: allow it.
  shortcut won't launch (GNOME)
      Right-click the icon > Allow Launching.
  ws ai: "the reply has no YAML code block"
      Copy the AI's whole reply, including the \`\`\`yaml block.

Stack traces: set WS_DEBUG=1.
Exit codes: 0 ok, 1 config problem, 2 usage, 3 something failed to launch.`,
  },
};

/** "ws <command> --help" shows the guide for that command. */
export const COMMAND_TOPIC: Record<string, string> = {
  add: 'start',
  ai: 'ai',
  edit: 'config',
  shortcut: 'shortcuts',
  doctor: 'troubleshooting',
  list: 'start',
};

export function guideIndex(): string {
  const width = Math.max(...Object.keys(GUIDES).map((k) => k.length));
  return Object.entries(GUIDES)
    .map(([k, g]) => `  ws help ${k.padEnd(width)}   ${g.title}`)
    .join('\n');
}
