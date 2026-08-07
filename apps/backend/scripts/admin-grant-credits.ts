#!/usr/bin/env bun

/**
 * Admin: Grant Promotional Credits
 *
 * Grants icon-generation credits to a single user by email. Creates a
 * `promotion` credit pack plus an immutable financial_audit_log entry, and
 * (best-effort) pushes an SSE balance update to the user's open sessions.
 *
 * It reuses creditsService.grantPromotionalCredits so pack creation, audit
 * logging, the MAX_BALANCE ceiling, and SSE notification stay identical to the
 * rest of the credits system (no duplicated financial logic). The grant itself
 * is the database function fn_grant_promotional_credits (migration 124), which
 * an operator can also call directly from Cloud SQL Studio: see docs/admin/.
 *
 * Usage:
 *   # Preview only (default - writes NOTHING):
 *   bun run scripts/admin-grant-credits.ts --email user@example.com --amount 100 --reason "Support goodwill"
 *
 *   # Actually grant (commits the pack + audit log):
 *   bun run scripts/admin-grant-credits.ts --email user@example.com --amount 100 --reason "Support goodwill" --execute
 *
 * Flags:
 *   --email      <email>  (required) target user's email (case-insensitive)
 *   --amount     <int>    (required) credits to grant (1..MAX_BALANCE)
 *   --reason     <text>   (required) audit-trail reason
 *   --granted-by <id>     who is running this (default: $USER, then 'admin-script')
 *   --execute             commit the grant (omit for a dry-run preview)
 *   --help                show this help
 *
 * Environment:
 *   DATABASE_URL  (required) point at prod via the Cloud SQL Auth Proxy, or run
 *                 this as a Cloud Run Job which provides the socket + IAM auth.
 *   REDIS_HOST / REDIS_PORT / REDIS_AUTH_TOKEN  (optional) only used for the
 *                 best-effort SSE balance push. Safe to omit - the grant still
 *                 commits and the user's app refreshes balance on next load.
 *   REDIS_DISABLED=1  (optional; the grant-credits Cloud Run Job sets it) skip
 *                 Redis entirely so an unreachable Redis never delays the run
 *                 or floods its logs with connection retries.
 */

import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import { closeConnection } from '../src/db/config';
import { parseArgs } from '../src/lib/cli-args';
import { createCreditsService } from '../src/services/credits.service';
import { createUserRepository } from '../src/repositories/user.repository';
import { createCreditPackRepository } from '../src/repositories/credit-pack.repository';
import { redisService } from '../src/services/redis';

const HELP = `Grant promotional icon credits to a user.

  bun run scripts/admin-grant-credits.ts --email <email> --amount <int> --reason <text> [--granted-by <id>] [--execute]

Default is a dry-run preview. Pass --execute to commit.`;

/** Close pooled connections so the process exits cleanly, then exit. */
async function shutdown(code: number): Promise<never> {
  try {
    await redisService.shutdown();
  } catch {
    // ignore - SSE/Redis is best-effort
  }
  try {
    await closeConnection();
  } catch {
    // ignore
  }
  process.exit(code);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help === true) {
    console.log(HELP);
    process.exit(0);
  }

  const email = typeof args.email === 'string' ? args.email.trim() : '';
  const amountRaw = typeof args.amount === 'string' ? args.amount : '';
  const reason = typeof args.reason === 'string' ? args.reason.trim() : '';
  const grantedBy =
    (typeof args['granted-by'] === 'string' && args['granted-by'].trim()) ||
    process.env.USER ||
    'admin-script';
  const execute = args.execute === true;
  const amount = Number(amountRaw);

  // Validate inputs (no DB connection needed yet)
  const errors: string[] = [];
  if (!email) errors.push('--email is required');
  if (!amountRaw || !Number.isInteger(amount) || amount <= 0) {
    errors.push('--amount must be a positive integer');
  } else if (amount > CREDIT_CONSTANTS.MAX_BALANCE) {
    errors.push(`--amount cannot exceed ${CREDIT_CONSTANTS.MAX_BALANCE}`);
  }
  if (!reason) errors.push('--reason is required');
  if (!process.env.DATABASE_URL)
    errors.push('DATABASE_URL environment variable is required');

  if (errors.length > 0) {
    console.error('❌ ' + errors.join('\n❌ '));
    console.error('\n' + HELP);
    process.exit(1);
  }

  // Look up the user
  const userRepo = createUserRepository();
  const user = await userRepo.findByEmail(email);
  if (!user) {
    console.error(`❌ No user found with email: ${email}`);
    await shutdown(1);
    return; // unreachable (shutdown exits); narrows `user` to non-null below
  }

  const creditPackRepo = createCreditPackRepository();
  const before = await creditPackRepo.getBalance(user.id);

  console.log('────────────────────────────────────────');
  console.log(`User:    ${user.email} (${user.id})`);
  console.log(
    `Current: ${before.total} credit(s) across ${before.activePacks} active pack(s)`,
  );
  console.log(`Grant:   +${amount} credit(s)`);
  console.log(`Reason:  "${reason}"`);
  console.log(`By:      ${grantedBy}`);
  console.log(`Result:  ${before.total + amount} credit(s)`);
  console.log('────────────────────────────────────────');

  // Preview-only guard so the dry run fails before anyone confirms. The
  // authoritative ceiling check is inside fn_grant_promotional_credits, which
  // re-checks it under an advisory lock at commit time.
  if (before.total + amount > CREDIT_CONSTANTS.MAX_BALANCE) {
    console.error(
      `❌ Grant would exceed the maximum balance of ${CREDIT_CONSTANTS.MAX_BALANCE.toLocaleString()}. Aborting.`,
    );
    await shutdown(1);
    return;
  }

  if (!execute) {
    console.log(
      '\n🔎 Dry run - nothing written. Re-run with --execute to apply.',
    );
    await shutdown(0);
    return;
  }

  const creditsService = createCreditsService();
  await creditsService.grantPromotionalCredits({
    firebaseUid: user.firebase_uid,
    userEmail: user.email,
    credits: amount,
    reason,
    grantedBy,
  });

  const after = await creditPackRepo.getBalance(user.id);
  console.log(
    `\n✅ Granted ${amount} credit(s) to ${user.email}. New balance: ${after.total}`,
  );
  await shutdown(0);
}

main().catch(async (error) => {
  console.error('\n❌ Grant failed:', error);
  await shutdown(1);
});
