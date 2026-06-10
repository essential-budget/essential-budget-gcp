/**
 * Pure decision logic for the manual-premium admin CLI
 * (apps/backend/scripts/admin-premium.ts): argument parsing and email-list
 * validation, kept free of I/O so it is unit-testable. The actual mutations
 * live in the database functions fn_grant_manual_premium and
 * fn_revoke_manual_premium; the CLI only calls them.
 */

import { parseArgs } from '../lib/cli-args';

export type PremiumCliRequest =
  | {
      command: 'grant';
      emails: string[];
      reason: string;
      grantedBy: string;
      execute: boolean;
    }
  | { command: 'revoke'; email: string; execute: boolean }
  | { command: 'list' };

export interface PremiumCliParseResult {
  request: PremiumCliRequest | null;
  errors: string[];
}

/** Loose shape check, mirroring the wrapper scripts' '*@*.*' glob. */
function looksLikeEmail(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

/**
 * Split a comma-separated email list: trim entries, drop empties, dedupe
 * case-insensitively (first occurrence wins), and collect invalid entries.
 */
export function parseEmailList(raw: string): {
  emails: string[];
  invalid: string[];
} {
  const emails: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const entry of raw.split(',')) {
    const email = entry.trim();
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (looksLikeEmail(email)) {
      emails.push(email);
    } else {
      invalid.push(email);
    }
  }

  return { emails, invalid };
}

/**
 * Parse and validate the CLI invocation. argv is process.argv.slice(2), so
 * argv[0] is the subcommand. envUser feeds the granted-by default chain
 * ($USER, then 'admin-script'), matching admin-grant-credits.ts.
 */
export function parsePremiumCliArgs(
  argv: string[],
  envUser?: string,
): PremiumCliParseResult {
  const command = argv[0];
  const args = parseArgs(argv.slice(1));
  const errors: string[] = [];

  if (command === 'list') {
    return { request: { command: 'list' }, errors };
  }

  if (command === 'grant') {
    const rawEmails = typeof args.emails === 'string' ? args.emails : '';
    const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
    const grantedBy =
      (typeof args['granted-by'] === 'string' && args['granted-by'].trim()) ||
      envUser ||
      'admin-script';

    const { emails, invalid } = parseEmailList(rawEmails);
    if (!rawEmails)
      errors.push('--emails is required (comma-separated for multiple users)');
    for (const entry of invalid)
      errors.push(`not a valid email address: ${entry}`);
    if (rawEmails && emails.length === 0 && invalid.length === 0) {
      errors.push('--emails contained no usable email addresses');
    }
    if (!reason) errors.push('--reason is required');

    if (errors.length > 0) return { request: null, errors };
    return {
      request: {
        command: 'grant',
        emails,
        reason,
        grantedBy,
        execute: args.execute === true,
      },
      errors,
    };
  }

  if (command === 'revoke') {
    const email = typeof args.email === 'string' ? args.email.trim() : '';
    if (!email) {
      errors.push('--email is required');
    } else if (email.includes(',')) {
      errors.push('revoke takes a single --email (no comma-separated lists)');
    } else if (!looksLikeEmail(email)) {
      errors.push(`not a valid email address: ${email}`);
    }

    if (errors.length > 0) return { request: null, errors };
    return {
      request: { command: 'revoke', email, execute: args.execute === true },
      errors,
    };
  }

  errors.push(
    command
      ? `unknown command: ${command} (expected grant, revoke, or list)`
      : 'a command is required: grant, revoke, or list',
  );
  return { request: null, errors };
}
