#!/usr/bin/env bun

/**
 * Admin: Manual Premium Access (grant / revoke / list)
 *
 * Thin CLI over the database functions that own the manual-premium logic:
 *   fn_grant_manual_premium(email, reason, set_by)
 *   fn_revoke_manual_premium(email)
 *   fn_list_manual_premium_users()
 *
 * All values are passed as SQL parameters (never interpolated), unlike the
 * legacy psql wrappers this replaces.
 *
 * Usage:
 *   # Preview only (default - writes NOTHING):
 *   bun run scripts/admin-premium.ts grant --emails "a@x.com,b@y.com" --reason "Beta testers"
 *
 *   # Commit:
 *   bun run scripts/admin-premium.ts grant --emails a@x.com --reason "Beta tester" --execute
 *   bun run scripts/admin-premium.ts revoke --email a@x.com --execute
 *
 *   # Read-only:
 *   bun run scripts/admin-premium.ts list
 *
 * Flags:
 *   grant:  --emails <e1,e2,...> --reason <text> [--granted-by <id>] [--execute]
 *   revoke: --email <email> [--execute]
 *   list:   (none)
 *
 * Environment:
 *   DATABASE_URL  (required) local dev DB, or provided by the backend-admin
 *                 Cloud Run Job (Cloud SQL socket + IAM auth).
 */

import { sql, closeConnection } from '../src/db/config';
import { parsePremiumCliArgs } from '../src/services/premium-admin';
import type { PremiumCliRequest } from '../src/services/premium-admin';

const HELP = `Manage manual premium access.

  bun run scripts/admin-premium.ts grant  --emails <e1,e2,...> --reason <text> [--granted-by <id>] [--execute]
  bun run scripts/admin-premium.ts revoke --email <email> [--execute]
  bun run scripts/admin-premium.ts list

Default is a dry-run preview for grant/revoke. Pass --execute to commit.`;

interface UserPremiumState {
  id: string;
  email: string;
  manual_premium_override: boolean;
  manual_premium_reason: string | null;
  manual_premium_set_at: Date | null;
  manual_premium_set_by: string | null;
}

async function shutdown(code: number): Promise<never> {
  try {
    await closeConnection();
  } catch {
    // ignore
  }
  process.exit(code);
}

async function fetchUserState(
  email: string,
): Promise<UserPremiumState | undefined> {
  const [user] = await sql<UserPremiumState[]>`
    SELECT id, email, manual_premium_override, manual_premium_reason,
           manual_premium_set_at, manual_premium_set_by
    FROM users
    WHERE email = ${email}
  `;
  return user;
}

function describeState(user: UserPremiumState): string {
  if (!user.manual_premium_override) return 'no manual override';
  const since = user.manual_premium_set_at?.toISOString() ?? 'unknown date';
  return `manual premium since ${since} by ${user.manual_premium_set_by ?? 'unknown'} ("${user.manual_premium_reason ?? ''}")`;
}

/** Preview a grant/revoke target. Returns false when the user does not exist. */
async function previewTarget(
  email: string,
  plannedAction: string,
): Promise<boolean> {
  const user = await fetchUserState(email);
  if (!user) {
    console.error(`❌ No user found with email: ${email}`);
    return false;
  }
  console.log(`User:    ${user.email} (${user.id})`);
  console.log(`Current: ${describeState(user)}`);
  console.log(`Planned: ${plannedAction}`);
  console.log('────────────────────────────────────────');
  return true;
}

async function runGrant(
  request: Extract<PremiumCliRequest, { command: 'grant' }>,
): Promise<number> {
  console.log('────────────────────────────────────────');
  let missing = 0;
  for (const email of request.emails) {
    if (
      !(await previewTarget(
        email,
        `grant manual premium (reason: "${request.reason}", by: ${request.grantedBy})`,
      ))
    ) {
      missing++;
    }
  }
  if (missing > 0) {
    console.error(
      `\n❌ ${missing} email(s) did not match a user. Nothing was written. Fix the list and re-run.`,
    );
    return 1;
  }

  if (!request.execute) {
    console.log(
      '\n🔎 Dry run - nothing written. Re-run with --execute to apply.',
    );
    return 0;
  }

  let failures = 0;
  for (const email of request.emails) {
    try {
      const [row] = await sql<
        Array<{
          user_id: string;
          email: string;
          previous_status: string;
          new_status: string;
          message: string;
        }>
      >`
        SELECT * FROM fn_grant_manual_premium(${email}, ${request.reason}, ${request.grantedBy})
      `;
      console.log(
        `✅ ${row.email}: ${row.previous_status} -> ${row.new_status} (${row.message})`,
      );
    } catch (error) {
      failures++;
      console.error(
        `❌ ${email}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  console.log(
    `\nGranted ${request.emails.length - failures}/${request.emails.length} user(s).`,
  );
  return failures > 0 ? 1 : 0;
}

async function runRevoke(
  request: Extract<PremiumCliRequest, { command: 'revoke' }>,
): Promise<number> {
  console.log('────────────────────────────────────────');
  const user = await fetchUserState(request.email);
  if (!user) {
    console.error(`❌ No user found with email: ${request.email}`);
    return 1;
  }
  console.log(`User:    ${user.email} (${user.id})`);
  console.log(`Current: ${describeState(user)}`);
  if (!user.manual_premium_override) {
    console.log('Planned: nothing to do - no manual override is set');
  } else {
    console.log(
      'Planned: remove the manual override (an active Stripe subscription, if any, keeps premium)',
    );
  }
  console.log('────────────────────────────────────────');

  if (!request.execute) {
    console.log(
      '\n🔎 Dry run - nothing written. Re-run with --execute to apply.',
    );
    return 0;
  }

  const [row] = await sql<
    Array<{ user_id: string; email: string; message: string }>
  >`
    SELECT * FROM fn_revoke_manual_premium(${request.email})
  `;
  console.log(`✅ ${row.email}: ${row.message}`);
  return 0;
}

async function runList(): Promise<number> {
  const rows = await sql<
    Array<{
      user_id: string;
      email: string;
      has_active_subscription: boolean;
      reason: string | null;
      granted_at: Date | null;
      granted_by: string | null;
    }>
  >`SELECT * FROM fn_list_manual_premium_users()`;

  console.log('────────────────────────────────────────');
  if (rows.length === 0) {
    console.log('No users with manual premium access.');
  } else {
    for (const row of rows) {
      const stripe = row.has_active_subscription
        ? 'also has active subscription'
        : 'manual only';
      console.log(
        `${row.email}  (${stripe})  since ${row.granted_at?.toISOString() ?? 'unknown'} by ${row.granted_by ?? 'unknown'}  "${row.reason ?? ''}"`,
      );
    }
    console.log(`\n${rows.length} user(s) with manual premium access.`);
  }
  console.log('────────────────────────────────────────');
  return 0;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.length === 0) {
    console.log(HELP);
    process.exit(0);
  }

  const { request, errors } = parsePremiumCliArgs(argv, process.env.USER);
  if (!request) {
    console.error('❌ ' + errors.join('\n❌ '));
    console.error('\n' + HELP);
    process.exit(1);
  }

  if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL environment variable is required');
    process.exit(1);
  }

  let code: number;
  switch (request.command) {
    case 'grant':
      code = await runGrant(request);
      break;
    case 'revoke':
      code = await runRevoke(request);
      break;
    case 'list':
      code = await runList();
      break;
  }
  await shutdown(code);
}

main().catch(async (error) => {
  console.error('\n❌ Command failed:', error);
  await shutdown(1);
});
