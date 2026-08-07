/**
 * Direct e2e-database fixture helpers.
 *
 * Specs create their data through the real API (see api-factory.ts). The ONE
 * exception is account-level fixture state that has no user-facing write path
 * because it is an admin/billing seam: premium status. The seed script marks
 * the long-lived test user premium via `users.manual_premium_override` (the
 * same manual seam admins use); a spec that signs up its own FRESH user
 * (fresh-user.ts) applies the identical seam here.
 *
 * The environment is passed explicitly (never inherited) and comes from
 * `fixtures/test-env.ts`, the module the playwright config also reads, so
 * this can only ever touch the e2e database - the same rule
 * scheduled-jobs.ts follows.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { E2E_DATABASE_URL } from '../fixtures/test-env';

const execFileAsync = promisify(execFile);

/**
 * Mark a user premium via the manual override seam (mirrors
 * scripts/database/e2e/seed-e2e-data.ts for the seeded test user). The UID is
 * bound as a parameter through the postgres client - never interpolated into
 * SQL text. Throws unless exactly one user row matched.
 */
export async function markUserPremiumByFirebaseUid(
  firebaseUid: string,
): Promise<void> {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL);
    const rows = await sql\`
      UPDATE users SET manual_premium_override = true
      WHERE firebase_uid = \${process.env.TARGET_FIREBASE_UID}
      RETURNING id
    \`;
    await sql.end();
    if (rows.length !== 1) {
      console.error(\`expected 1 user row, matched \${rows.length}\`);
      process.exit(1);
    }
  `;
  try {
    await execFileAsync('bun', ['-e', script], {
      env: {
        ...process.env,
        DATABASE_URL: E2E_DATABASE_URL,
        TARGET_FIREBASE_UID: firebaseUid,
      },
      timeout: 30_000,
    });
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new Error(
      `markUserPremiumByFirebaseUid(${firebaseUid}) failed: ${
        e.stderr ?? e.message ?? ''
      }`,
    );
  }
}

/**
 * Age a user's sign-up date by N days (UPDATE users.created_at backwards).
 * The receipt scan allowance anchors its anniversary windows on the sign-up
 * day for never-premium users, so aging past one month moves a fixture user
 * out of the first-month scan boost and onto the standard monthly cap.
 */
export async function ageUserSignupByEmail(
  email: string,
  days: number,
): Promise<void> {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL);
    const rows = await sql\`
      UPDATE users
      SET created_at = created_at - (\${process.env.AGE_DAYS} || ' days')::interval
      WHERE email = \${process.env.TARGET_EMAIL}
      RETURNING id
    \`;
    await sql.end();
    if (rows.length !== 1) {
      console.error(\`expected 1 user row, matched \${rows.length}\`);
      process.exit(1);
    }
  `;
  try {
    await execFileAsync('bun', ['-e', script], {
      env: {
        ...process.env,
        DATABASE_URL: E2E_DATABASE_URL,
        TARGET_EMAIL: email,
        AGE_DAYS: String(days),
      },
      timeout: 30_000,
    });
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new Error(
      `ageUserSignupByEmail(${email}) failed: ${e.stderr ?? e.message ?? ''}`,
    );
  }
}
