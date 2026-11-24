/** Header written at the top of a new config file. */
export function configHeader(editor: string): string {
  return `# ws: workspace launcher config.
# "ws <name>" opens a workspace, "ws <name> --dry-run" previews it, "ws doctor" checks this file.
# Any string value can be given per OS:  run: { win: ..., mac: ..., linux: ..., default: ... }
version: 1

settings:
  # Command that opens a folder: code, cursor, zed, idea, subl ...
  editor: ${editor}
  # auto, merged, or one of: wt, conhost, iterm, terminal-app, gnome-terminal,
  # konsole, xfce4-terminal, kitty, wezterm, alacritty, x-terminal-emulator
  terminal: auto
  # Base folder for relative paths below:
  # root: ~/code
  # Default shell for terminals (Windows: powershell, pwsh or cmd):
  # shell: zsh
`;
}

/** Commented example appended by "ws edit" when it creates a fresh config. */
export const EXAMPLE_WORKSPACE = `
workspaces:
  # Run "ws add" inside a project folder to add workspaces automatically.
  # A hand-written example (uncomment to use):
  #
  # shop:
  #   description: Shop web stack
  #   editor:                       # folders to open in the editor, one window each
  #     - ~/code/shop/api
  #     - ~/code/shop/web
  #   terminals:
  #     - name: api
  #       cwd: ~/code/shop/api
  #       run:
  #         win: .\\.venv\\Scripts\\Activate.ps1; uvicorn main:app --reload
  #         default: . .venv/bin/activate && uvicorn main:app --reload
  #     - name: web
  #       cwd: ~/code/shop/web
  #       run: npm run dev
  #     - name: shell               # no run: just a shell in that folder
  #       cwd: ~/code/shop/api
  #   urls:
  #     - url: http://localhost:3000
  #       wait_for: localhost:3000  # open once the dev server is listening
  #   explorer:
  #     - ~/code/shop/docs
  #   apps:
  #     - win: '"C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe"'
  #       mac: open -a Docker
`;

export const EDITOR_CANDIDATES = ['code', 'cursor', 'codium', 'zed', 'subl', 'idea', 'webstorm', 'pycharm', 'fleet'];
