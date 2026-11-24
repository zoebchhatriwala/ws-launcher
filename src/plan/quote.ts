/** POSIX sh single-quoting; safe for any string. */
export function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Quote only when needed, for display and for typing into a shell. */
export function shQuoteIfNeeded(s: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : shQuote(s);
}

export function shJoin(argv: string[]): string {
  return argv.map(shQuoteIfNeeded).join(' ');
}

/** PowerShell single-quoted string literal. */
export function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * Double-quote an argument for a cmd.exe command line that ends up in a program parsing
 * MSVCRT rules. Trailing backslashes are doubled so they do not escape the closing quote.
 */
export function cmdQuote(s: string): string {
  return `"${s.replace(/"/g, '""').replace(/(\\+)$/, '$1$1')}"`;
}

/** Escape text for use after a cmd.exe builtin such as `title` inside a batch file. */
export function batchEscape(s: string): string {
  return s.replace(/%/g, '%%').replace(/([\^&|<>()])/g, '^$1');
}

/** AppleScript string literal. */
export function appleQuote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** fish single-quoted string literal. */
export function fishQuote(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** Windows Terminal treats `;` as its subcommand separator; escape it inside arguments. */
export function wtEscape(s: string): string {
  return s.replace(/;/g, '\\;');
}

/**
 * MSVCRT-style quoting of one argument, as CreateProcess consumers expect.
 * Used when building a command line by hand (e.g. after `start`).
 */
export function winArg(s: string): string {
  if (s && !/[\s"]/.test(s)) return s;
  let out = '"';
  let backslashes = 0;
  for (const ch of s) {
    if (ch === '\\') {
      backslashes++;
      continue;
    }
    if (ch === '"') {
      out += '\\'.repeat(backslashes * 2 + 1) + '"';
    } else {
      out += '\\'.repeat(backslashes) + ch;
    }
    backslashes = 0;
  }
  return out + '\\'.repeat(backslashes * 2) + '"';
}

/** Split a simple command line ("code -n", "\"C:\\Program Files\\x.exe\" --flag"). Backslashes are literal. */
export function splitCommandLine(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const ch of s.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

/** Turn a terminal name into a safe file name stem. */
export function fileStem(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_') || 'terminal';
}
