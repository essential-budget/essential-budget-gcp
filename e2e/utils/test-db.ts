/**
 * Direct e2e-database fixture helpers.
 *
 * Specs create their data through the real API (see api-factory.ts). The ONLY
 * exceptions are account-level fixture states that have no user-facing write
 * path because they are an admin/billing seam: premium status, the AI credit
 * ledger, and a beta feature flag. The seed script marks the long-lived test
 * user premium via `users.manual_premium_override` (the same manual seam
 * admins use); a spec that signs up its own FRESH user (fresh-user.ts)
 * applies the identical seam here. `users.beta_features` is the same kind of
 * seam: the owner turns a flag on with the SQL in
 * `docs/implementation/beta-feature-flags.md` and no endpoint can, so a spec
 * for a gated feature grants it the same way.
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
/**
 * Exhaust a user's monthly AI credit allowance by inserting one over-limit
 * premium-billed ai_usage row (billing seam with no user-facing write path,
 * same exception class as the premium override above). The blocked state is
 * what the "Add 500 AI Credits" purchase surface hangs off (v2 pricing D8).
 */
export async function exhaustAiCreditsByFirebaseUid(
  firebaseUid: string,
): Promise<void> {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL);
    const rows = await sql\`
      INSERT INTO ai_usage (
        user_id, endpoint, model, usage_type, prompt_tokens,
        completion_tokens, total_tokens, response_time_ms,
        prompt_cost_cents, completion_cost_cents, total_cost_cents,
        billing_source
      )
      SELECT id, 'e2e-exhaust-ai-credits', 'e2e-fixture', 1, 0, 0, 0, 0,
             0, 600, 600, 1
      FROM users WHERE firebase_uid = \${process.env.TARGET_FIREBASE_UID}
      RETURNING id
    \`;
    await sql.end();
    if (rows.length !== 1) {
      console.error(\`expected 1 usage row inserted, got \${rows.length}\`);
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
      `exhaustAiCreditsByFirebaseUid(${firebaseUid}) failed: ${
        e.stderr ?? e.message ?? ''
      }`,
    );
  }
}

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
 * Turn a beta feature flag on for a user (support modal A2, S10).
 *
 * `users.beta_features` has no write endpoint by design - the owner enables a
 * flag per account with the SQL in `docs/implementation/beta-feature-flags.md`
 * - so a spec for a gated feature (the Support & Feedback UI and the whole of
 * `/api/support/*`) grants it here, through the same
 * `array_append(array_remove(...))` shape the documented SQL uses: applying it
 * twice leaves one entry, so a re-run against a database that was not reset
 * behaves exactly like the first run.
 *
 * Both the UID and the flag are bound as parameters through the postgres
 * client - never interpolated into SQL text. Throws unless exactly one user
 * row matched, so a spec can never silently run against an unflagged account
 * (which would answer 403 everywhere and read as a product failure).
 */
export async function markUserBetaFeatureByFirebaseUid(
  firebaseUid: string,
  feature: string,
): Promise<void> {
  const script = `
    import postgres from 'postgres';
    const sql = postgres(process.env.DATABASE_URL);
    const feature = process.env.TARGET_BETA_FEATURE;
    const rows = await sql\`
      UPDATE users
      SET beta_features = array_append(
        array_remove(beta_features, \${feature}::text),
        \${feature}::text
      )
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
        TARGET_BETA_FEATURE: feature,
      },
      timeout: 30_000,
    });
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new Error(
      `markUserBetaFeatureByFirebaseUid(${firebaseUid}, ${feature}) failed: ${
        e.stderr ?? e.message ?? ''
      }`,
    );
  }
}
