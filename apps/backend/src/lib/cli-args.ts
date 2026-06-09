/**
 * Minimal CLI flag parser for the admin scripts in apps/backend/scripts/.
 *
 * Tokens starting with '--' become keys; the following token is taken as the
 * value unless it is missing or is itself a flag, in which case the flag is
 * boolean true. Positional tokens (e.g. a subcommand) are ignored here; read
 * them from argv directly.
 */

export interface ParsedArgs {
  [key: string]: string | boolean;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = true; // boolean flag
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}
