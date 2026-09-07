/**
 * Migration 148 (support tickets A1, requirements R1 and R2, decisions S1
 * and S2, Amendment A1 #3): the schema as laid down, proved against a real
 * Postgres.
 *
 * What is asserted, and why each assertion is not decorative:
 *
 *   - The migration applies a SECOND time without error (R1: idempotent on
 *     re-run). The file is read from disk and executed the way the migration
 *     runner executes it (one transaction, as db_owner).
 *   - Every object is owned by db_owner and db_app holds exactly the intended
 *     privileges: CRUD on the four support tables, SELECT only on
 *     staff_audit_log, and NO EXECUTE on fn_set_staff, from PUBLIC either
 *     (R2). The default-privilege setup of the local roles grants CRUD and
 *     EXECUTE to db_app on every new object, so a migration that forgot its
 *     REVOKEs would pass a test that only looked at the GRANTs.
 *   - `v_users` has no `is_staff` column (S2): the flag never reaches the
 *     view the auth middleware reads.
 *   - The CHECK constraints carry exactly the shared enums' members
 *     (`packages/shared` `schemas/support/enums.ts`, `packages/admin-shared`
 *     `TicketEventKindSchema`): a member added on one side and not the other
 *     fails here, not at the first insert in production.
 *   - `notifications_type_check` holds the FULL ground-truth list plus
 *     `support_reply` (ground truth §1; the 145 reminder: a type missing from
 *     the CHECK fails silently at insert when the caller swallows errors).
 *   - Under `SET LOCAL ROLE db_app` (the production runtime role): the
 *     function is not executable, and a direct `UPDATE users SET is_staff`
 *     raises FROM THE GUARD, also after the `set_config('app.staff_change',
 *     ...)` bypass the plan review found against the spec's original guard.
 *     An INSERT of a row BORN staff (`is_staff = true`) raises from the same
 *     guard (the A.2 review found the UPDATE-only trigger left this door
 *     open), and an INSERT that takes the column's default succeeds, since
 *     ordinary sign-up must not be affected. Locally db_app holds no grant on
 *     `users` at all, so a naive test would see "permission denied for table
 *     users" and prove nothing about the trigger; each probe therefore GRANTs
 *     what the statement needs to db_app inside the same rolled-back
 *     transaction and asserts the guard's own message.
 *   - As the owner: fn_set_staff flips the flag, returns the row, writes the
 *     audit row (email matched case-insensitively, inputs trimmed), raises on
 *     an unknown email and on a blank email / set-by / reason; the audit row
 *     SURVIVES deleting the target user (`target_user_id` nulled, the email
 *     kept).
 *   - Deleting a support_attachments row enqueues its gcs_path into
 *     pending_storage_deletions, under db_app, and a path already queued is
 *     not an error (ON CONFLICT DO NOTHING).
 *
 * Migration 149 (support desk C, R1) adds `support_macros` and is proved the
 * same way at the end of this file: a second apply, ownership and grants, the
 * FKs' ON DELETE SET NULL, and - the load-bearing one - EXACT member parity
 * between `support_macros_category_check` and `SupportCategorySchema`, plus
 * the title/body length CHECKs at their boundaries.
 *
 * DB-direct (real Postgres; no HTTP, no emulator), the `frontend-errors`
 * shape. Every probe that writes runs in a transaction that is rolled back,
 * and the few committed rows carry a per-run marker and are removed in
 * `afterAll`.
 *
 * Environment: `db_app` and `db_owner` must exist and the connecting user
 * must be able to `SET ROLE` to both (`reset-e2e-db.sh` and
 * `reset-local-db.sh` create the roles and grant them to the connecting
 * user). If the switch fails, fix the environment; never drop the switch.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_e2e \
 *     bun test --preload ./test-preload.ts integration-tests/support-schema.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { sql } from '../src/db/config';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_MESSAGE_MAX,
  TICKET_STATUSES,
  SupportSourceSchema,
  SupportAuthorRoleSchema,
} from '@my-eb-app/shared/schemas/support';
import {
  MACRO_TITLE_MAX,
  MessageVisibilitySchema,
  TicketEventKindSchema,
} from '@my-eb-app/admin-shared';

const RUN = `a2-schema-${Date.now()}`;
const EMAIL = (label: string) => `support-schema-${label}-${RUN}@example.com`;

/** Ground truth §1: migration 145's list, verbatim. 148 adds support_reply. */
const NOTIFICATION_TYPES_145 = [
  'budget_invite',
  'budget_updated',
  'access_changed',
  'access_revoked',
  'budget_deleted',
  'user_left',
  'owner_demoted',
  'theme_published',
  'icon_set_published',
  'plaid_reauth_required',
  'plaid_consent_expiring',
  'plaid_connection_restored',
  'bill_due_digest',
  'receipt_price_low',
  'receipt_recap_annual',
  'account_removal_notice',
  'plaid_removal_scheduled',
  'system',
];

const SUPPORT_TABLES = [
  'support_tickets',
  'support_messages',
  'support_attachments',
  'support_ticket_events',
] as const;

const FN_SET_STAFF = 'public.fn_set_staff(text,boolean,text,text)';

class Rollback extends Error {}

/** Run `fn` in a transaction that is always rolled back; returns what it returned. */
async function rolledBack<T>(fn: (tx: typeof sql) => Promise<T>): Promise<T> {
  let result: T | undefined;
  await sql
    .begin(async (tx) => {
      result = await fn(tx as unknown as typeof sql);
      throw new Rollback();
    })
    .catch((e) => {
      if (!(e instanceof Rollback)) throw e;
    });
  return result as T;
}

/** The error a statement raises, so the message can be asserted. */
async function errorOf(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (e) {
    return e as Error;
  }
  throw new Error('expected the statement to raise');
}

/** The quoted members of a `col IN (...)` CHECK, as Postgres prints it. */
async function checkMembers(table: string, column: string): Promise<string[]> {
  const rows = await sql<Array<{ def: string }>>`
    SELECT pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    WHERE c.conrelid = ${table}::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE ${'CHECK ((' + column + ' = ANY%'}
  `;
  expect(rows).toHaveLength(1);
  return [...rows[0]!.def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!);
}

let userId: string;

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${`firebase_${userId}`}, ${EMAIL('user')})
  `;
});

afterAll(async () => {
  await sql`DELETE FROM users WHERE id = ${userId}`;
  await sql`DELETE FROM staff_audit_log WHERE target_email LIKE ${'%' + RUN + '%'}`;
});

describe('migration 148 is idempotent', () => {
  test('applies a second time, the way the runner applies it, without error', async () => {
    const file = join(
      import.meta.dir,
      '..',
      'migrations',
      '148_support_tickets.sql',
    );
    const content = await readFile(file, 'utf-8');
    // One transaction, as the connecting user: the shape reset-e2e-db.sh
    // applies every migration in (psql, BEGIN/\i/COMMIT), which is how the
    // e2e and integration databases were built. (The runner's `SET LOCAL
    // ROLE db_owner` is not used here: on those databases the pre-022
    // tables such as `users` are owned by the connecting user, not by
    // db_owner, so the ALTER TABLE in section 1 would be refused for a
    // reason that has nothing to do with the migration's idempotency.)
    await sql.begin(async (tx) => {
      // sql-injection-ignore: the migration file from version control
      await tx.unsafe(content);
    });
    const [{ count }] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename = ANY(${[...SUPPORT_TABLES, 'staff_audit_log']})
    `;
    expect(count).toBe(5);
  });
});

describe('ownership and privileges (R1, R2)', () => {
  test('every table is owned by db_owner', async () => {
    const rows = await sql<Array<{ tablename: string; tableowner: string }>>`
      SELECT tablename, tableowner FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename = ANY(${[...SUPPORT_TABLES, 'staff_audit_log']})
      ORDER BY tablename
    `;
    expect(rows.map((r) => r.tablename)).toEqual(
      [...SUPPORT_TABLES, 'staff_audit_log'].sort(),
    );
    for (const row of rows) expect(row.tableowner).toBe('db_owner');
  });

  test('the three functions are owned by db_owner; fn_set_staff is SECURITY INVOKER by design', async () => {
    const rows = await sql<
      Array<{ proname: string; owner: string; prosecdef: boolean }>
    >`
      SELECT proname, pg_get_userbyid(proowner) AS owner, prosecdef
      FROM pg_proc
      WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('fn_set_staff', 'fn_guard_users_is_staff', 'fn_enqueue_support_attachment_deletion')
      ORDER BY proname
    `;
    expect(rows.map((r) => r.proname)).toEqual([
      'fn_enqueue_support_attachment_deletion',
      'fn_guard_users_is_staff',
      'fn_set_staff',
    ]);
    for (const row of rows) {
      expect(row.owner).toBe('db_owner');
      // Invoker: the UPDATE inside fn_set_staff runs as the caller, so the
      // guard trigger's role check still applies to it.
      expect(row.prosecdef).toBe(false);
    }
  });

  test('db_app holds CRUD on the four support tables and SELECT only on staff_audit_log', async () => {
    for (const table of SUPPORT_TABLES) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const [{ ok }] = await sql<Array<{ ok: boolean }>>`
          SELECT has_table_privilege('db_app', ${table}, ${priv}) AS ok
        `;
        expect({ table, priv, ok }).toEqual({ table, priv, ok: true });
      }
    }
    for (const [priv, expected] of [
      ['SELECT', true],
      ['INSERT', false],
      ['UPDATE', false],
      ['DELETE', false],
    ] as const) {
      const [{ ok }] = await sql<Array<{ ok: boolean }>>`
        SELECT has_table_privilege('db_app', 'staff_audit_log', ${priv}) AS ok
      `;
      expect({ priv, ok }).toEqual({ priv, ok: expected });
    }
  });

  test('fn_set_staff is executable by neither db_app nor PUBLIC', async () => {
    const [{ ok }] = await sql<Array<{ ok: boolean }>>`
      SELECT has_function_privilege('db_app', ${FN_SET_STAFF}, 'EXECUTE') AS ok
    `;
    expect(ok).toBe(false);
    // aclexplode reports PUBLIC as grantee 0; a NULL acl would mean the
    // default (EXECUTE to PUBLIC) still applies, so the acl must be present
    // and carry no PUBLIC entry.
    const [{ acl_present, public_entries }] = await sql<
      Array<{ acl_present: boolean; public_entries: number }>
    >`
      SELECT p.proacl IS NOT NULL AS acl_present,
             (SELECT count(*)::int FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_entries
      FROM pg_proc p
      WHERE p.oid = ${FN_SET_STAFF}::regprocedure
    `;
    expect(acl_present).toBe(true);
    expect(public_entries).toBe(0);
  });

  test('the six indexes exist, the staged-attachment one partial on ticket_id IS NULL', async () => {
    const rows = await sql<Array<{ indexname: string; indexdef: string }>>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = ANY(${[...SUPPORT_TABLES]})
        AND indexname LIKE 'idx_support_%'
      ORDER BY indexname
    `;
    expect(rows.map((r) => r.indexname)).toEqual([
      'idx_support_attachments_user_staged',
      'idx_support_messages_ticket',
      'idx_support_ticket_events_ticket',
      'idx_support_tickets_status',
      'idx_support_tickets_user_id',
    ]);
    const staged = rows.find(
      (r) => r.indexname === 'idx_support_attachments_user_staged',
    )!;
    expect(staged.indexdef).toContain('WHERE (ticket_id IS NULL)');
    const byUser = rows.find(
      (r) => r.indexname === 'idx_support_tickets_user_id',
    )!;
    expect(byUser.indexdef).toContain('(user_id, created_at DESC)');
  });

  test('the two triggers are wired to their tables and events', async () => {
    const rows = await sql<Array<{ tgname: string; def: string }>>`
      SELECT tgname, pg_get_triggerdef(oid) AS def FROM pg_trigger
      WHERE NOT tgisinternal
        AND tgname IN ('trg_users_is_staff_guard', 'trg_support_attachments_storage_delete')
      ORDER BY tgname
    `;
    expect(rows).toHaveLength(2);
    expect(rows[0]!.def).toContain(
      'AFTER DELETE ON public.support_attachments FOR EACH ROW EXECUTE FUNCTION fn_enqueue_support_attachment_deletion()',
    );
    expect(rows[1]!.def).toContain(
      'BEFORE INSERT OR UPDATE OF is_staff ON public.users FOR EACH ROW EXECUTE FUNCTION fn_guard_users_is_staff()',
    );
  });
});

describe('the staff flag stays out of the view (S2)', () => {
  test('users.is_staff is boolean NOT NULL DEFAULT false; v_users has no such column', async () => {
    const cols = await sql<
      Array<{
        table_name: string;
        is_nullable: string;
        column_default: string | null;
        data_type: string;
      }>
    >`
      SELECT table_name, is_nullable, column_default, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('users', 'v_users')
        AND column_name = 'is_staff'
    `;
    expect([...cols]).toEqual([
      {
        table_name: 'users',
        is_nullable: 'NO',
        column_default: 'false',
        data_type: 'boolean',
      },
    ]);
    // And the view still answers (it was not dropped by the migration).
    const [{ n }] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM v_users WHERE id = ${userId}
    `;
    expect(n).toBe(1);
  });
});

describe('the CHECK constraints carry the shared enums', () => {
  test('support_tickets.category and .status, .source', async () => {
    expect(await checkMembers('support_tickets', 'category')).toEqual([
      ...SUPPORT_CATEGORIES,
    ]);
    expect(await checkMembers('support_tickets', 'status')).toEqual([
      ...TICKET_STATUSES,
    ]);
    expect(await checkMembers('support_tickets', 'source')).toEqual(
      SupportSourceSchema.options,
    );
  });

  test('support_messages.author_role and .visibility', async () => {
    expect(await checkMembers('support_messages', 'author_role')).toEqual(
      SupportAuthorRoleSchema.options,
    );
    expect(await checkMembers('support_messages', 'visibility')).toEqual(
      MessageVisibilitySchema.options,
    );
  });

  test('support_ticket_events.kind', async () => {
    expect(await checkMembers('support_ticket_events', 'kind')).toEqual(
      TicketEventKindSchema.options,
    );
  });

  test('support_attachments.size_bytes is 1..1500000', async () => {
    const [{ def }] = await sql<Array<{ def: string }>>`
      SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
      WHERE c.conrelid = 'support_attachments'::regclass AND c.contype = 'c'
    `;
    expect(def).toBe('CHECK (((size_bytes > 0) AND (size_bytes <= 1500000)))');
  });
});

describe('notifications_type_check (ground truth §1 plus support_reply)', () => {
  test('the constraint holds every 145 member plus support_reply and nothing else', async () => {
    const members = await checkMembers('notifications', 'type');
    expect([...members].sort()).toEqual(
      [...NOTIFICATION_TYPES_145, 'support_reply'].sort(),
    );
    expect(members).not.toContain('app_update');
  });

  test('a support_reply row inserts; an app_update row is refused (rolled back)', async () => {
    const inserted = await rolledBack(async (tx) => {
      // row-security-ignore: probe with an explicit user_id
      const rows = await tx`
        INSERT INTO notifications (user_id, type, data)
        VALUES (${userId}, 'support_reply', '{}'::jsonb)
        RETURNING type
      `;
      return rows.length;
    });
    expect(inserted).toBe(1);

    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        // row-security-ignore: probe with an explicit user_id
        await tx`
          INSERT INTO notifications (user_id, type, data)
          VALUES (${userId}, 'app_update', '{}'::jsonb)
        `;
      }),
    );
    expect(err.message).toContain('notifications_type_check');
  });
});

describe('under SET LOCAL ROLE db_app (the production runtime role)', () => {
  test('calling fn_set_staff is a permission error', async () => {
    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        await tx`SET LOCAL ROLE db_app`;
        await tx`SELECT * FROM fn_set_staff(${EMAIL('user')}, true, 'test', 'probe')`;
      }),
    );
    expect(err.message).toContain(
      'permission denied for function fn_set_staff',
    );
  });

  test('a direct UPDATE of is_staff raises from the guard, even with the set_config bypass and table UPDATE granted', async () => {
    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        // The production shape: the runtime role can UPDATE the table. Granted
        // here, inside the rolled-back transaction, so the error below is the
        // trigger's and not a missing table privilege.
        // SELECT too: the WHERE clause reads `id`.
        await tx`GRANT SELECT, UPDATE ON users TO db_app`;
        await tx`SET LOCAL ROLE db_app`;
        // The spec's original guard keyed on this setting; the review showed
        // any role can set it. The role check must not care.
        await tx`SELECT set_config('app.staff_change', 'fn_set_staff', true)`;
        await tx`UPDATE users SET is_staff = true WHERE id = ${userId}`;
      }),
    );
    expect(err.message).toContain(
      'users.is_staff may only be changed by a db_owner member through fn_set_staff',
    );
    expect(err.message).toContain('current role: db_app');
    expect((err as Error & { code?: string }).code).toBe('42501');

    const [{ is_staff }] = await sql<Array<{ is_staff: boolean }>>`
      SELECT is_staff FROM users WHERE id = ${userId}
    `;
    expect(is_staff).toBe(false);
  });

  test('an INSERT of a row born staff raises from the guard, with table INSERT granted', async () => {
    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        // The production shape again: the runtime role can INSERT into users
        // (sign-up). Granted transaction-locally for the same reason as above.
        await tx`GRANT SELECT, INSERT ON users TO db_app`;
        await tx`SET LOCAL ROLE db_app`;
        await tx`
          INSERT INTO users (id, firebase_uid, email, is_staff)
          VALUES (${randomUUID()}, ${'born-staff-' + RUN}, ${EMAIL('born-staff')}, true)
        `;
      }),
    );
    expect(err.message).toContain(
      'users.is_staff may only be changed by a db_owner member through fn_set_staff',
    );
    expect(err.message).toContain('current role: db_app');
    expect((err as Error & { code?: string }).code).toBe('42501');

    const [{ n }] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM users WHERE email = ${EMAIL('born-staff')}
    `;
    expect(n).toBe(0);
  });

  test('an INSERT ... ON CONFLICT DO UPDATE SET is_staff raises from the guard too (the upsert door)', async () => {
    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        await tx`GRANT SELECT, INSERT, UPDATE ON users TO db_app`;
        await tx`SET LOCAL ROLE db_app`;
        await tx`
          INSERT INTO users (id, firebase_uid, email, is_staff)
          VALUES (${randomUUID()}, ${`firebase_${userId}`}, ${EMAIL('user')}, true)
          ON CONFLICT (firebase_uid) DO UPDATE SET is_staff = EXCLUDED.is_staff
        `;
      }),
    );
    expect(err.message).toContain(
      'users.is_staff may only be changed by a db_owner member through fn_set_staff',
    );
    expect((err as Error & { code?: string }).code).toBe('42501');

    const [{ is_staff }] = await sql<Array<{ is_staff: boolean }>>`
      SELECT is_staff FROM users WHERE id = ${userId}
    `;
    expect(is_staff).toBe(false);
  });

  test('an INSERT that takes the default is_staff (ordinary sign-up) succeeds under db_app (rolled back)', async () => {
    const flag = await rolledBack(async (tx) => {
      await tx`GRANT SELECT, INSERT ON users TO db_app`;
      await tx`SET LOCAL ROLE db_app`;
      const [row] = await tx<Array<{ is_staff: boolean }>>`
        INSERT INTO users (id, firebase_uid, email)
        VALUES (${randomUUID()}, ${'sign-up-' + RUN}, ${EMAIL('sign-up')})
        RETURNING is_staff
      `;
      return row!.is_staff;
    });
    expect(flag).toBe(false);
  });

  test('the guard is a role check: the same direct UPDATE passes for a db_owner member (rolled back)', async () => {
    const flipped = await rolledBack(async (tx) => {
      await tx`UPDATE users SET is_staff = true WHERE id = ${userId}`;
      const [row] = await tx<Array<{ is_staff: boolean }>>`
        SELECT is_staff FROM users WHERE id = ${userId}
      `;
      return row!.is_staff;
    });
    expect(flipped).toBe(true);
  });
});

describe('fn_set_staff as the owner (R2)', () => {
  test('flips the flag, returns the row and writes the audit row; email case-insensitive, inputs trimmed', async () => {
    const email = EMAIL('user');
    const rows = await sql<
      Array<{ user_id: string; email: string; is_staff: boolean }>
    >`SELECT * FROM fn_set_staff(${'  ' + email.toUpperCase() + ' '}, true, '  weston ', ' joins the desk ')`;
    expect([...rows]).toEqual([{ user_id: userId, email, is_staff: true }]);

    const [{ is_staff }] = await sql<Array<{ is_staff: boolean }>>`
      SELECT is_staff FROM users WHERE id = ${userId}
    `;
    expect(is_staff).toBe(true);

    const audit = await sql<
      Array<{
        target_user_id: string | null;
        target_email: string;
        is_staff: boolean;
        set_by: string;
        reason: string;
      }>
    >`
      SELECT target_user_id, target_email, is_staff, set_by, reason
      FROM staff_audit_log WHERE target_email = ${email} ORDER BY created_at
    `;
    expect([...audit]).toEqual([
      {
        target_user_id: userId,
        target_email: email,
        is_staff: true,
        set_by: 'weston',
        reason: 'joins the desk',
      },
    ]);

    const back = await sql<Array<{ is_staff: boolean }>>`
      SELECT * FROM fn_set_staff(${email}, false, 'weston', 'leaves the desk')
    `;
    expect(back[0]!.is_staff).toBe(false);
    const [{ n }] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM staff_audit_log WHERE target_email = ${email}
    `;
    expect(n).toBe(2);
  });

  test('raises on an unknown email and on a blank email, set-by or reason', async () => {
    const unknown = await errorOf(
      () =>
        sql`SELECT * FROM fn_set_staff(${EMAIL('nobody')}, true, 'weston', 'reason')`,
    );
    expect(unknown.message).toContain('User not found with email');

    const blankEmail = await errorOf(
      () => sql`SELECT * FROM fn_set_staff('   ', true, 'weston', 'reason')`,
    );
    expect(blankEmail.message).toContain('An email is required');

    const blankSetBy = await errorOf(
      () =>
        sql`SELECT * FROM fn_set_staff(${EMAIL('user')}, true, '  ', 'reason')`,
    );
    expect(blankSetBy.message).toContain('A set-by identifier is required');

    const blankReason = await errorOf(
      () =>
        sql`SELECT * FROM fn_set_staff(${EMAIL('user')}, true, 'weston', '')`,
    );
    expect(blankReason.message).toContain('A reason is required');

    // Nothing above wrote an audit row.
    const [{ n }] = await sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM staff_audit_log
      WHERE target_email = ${EMAIL('user')}
    `;
    expect(n).toBe(2);
  });

  test('the audit row survives deleting the target user', async () => {
    const targetId = randomUUID();
    const email = EMAIL('departing');
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${targetId}, ${`firebase_${targetId}`}, ${email})
    `;
    await sql`SELECT * FROM fn_set_staff(${email}, true, 'weston', 'temporary')`;
    await sql`DELETE FROM users WHERE id = ${targetId}`;

    const audit = await sql<
      Array<{
        target_user_id: string | null;
        target_email: string;
        is_staff: boolean;
      }>
    >`
      SELECT target_user_id, target_email, is_staff FROM staff_audit_log
      WHERE target_email = ${email}
    `;
    expect([...audit]).toEqual([
      { target_user_id: null, target_email: email, is_staff: true },
    ]);
  });
});

describe('the attachment storage-deletion trigger', () => {
  test('deleting an attachment row under db_app enqueues its gcs_path; an already-queued path is not an error', async () => {
    const result = await rolledBack(async (tx) => {
      const ticketId = randomUUID();
      const attachmentA = randomUUID();
      const attachmentB = randomUUID();
      const pathA = `support/${userId}/${attachmentA}.png`;
      const pathB = `support/${userId}/${attachmentB}.jpg`;

      // row-security-ignore: fixture rows for this run's own user
      await tx`
        INSERT INTO support_tickets (id, user_id, category, subject, context)
        VALUES (${ticketId}, ${userId}, 'bug', 'trigger probe', '{}'::jsonb)
      `;
      // row-security-ignore: fixture rows for this run's own user
      await tx`
        INSERT INTO support_attachments (id, user_id, ticket_id, gcs_path, mime, size_bytes)
        VALUES (${attachmentA}, ${userId}, ${ticketId}, ${pathA}, 'image/png', 10),
               (${attachmentB}, ${userId}, ${ticketId}, ${pathB}, 'image/jpeg', 20)
      `;
      // pathB is already queued: the trigger's ON CONFLICT must swallow it.
      await tx`INSERT INTO pending_storage_deletions (object_path) VALUES (${pathB})`;

      await tx`SET LOCAL ROLE db_app`;
      // row-security-ignore: probe of the runtime role's own delete
      const deleted = await tx`
        DELETE FROM support_attachments WHERE user_id = ${userId} AND ticket_id = ${ticketId}
      `;
      const queued = await tx<Array<{ object_path: string }>>`
        SELECT object_path FROM pending_storage_deletions
        WHERE object_path IN (${pathA}, ${pathB})
        ORDER BY object_path
      `;
      return {
        deleted: deleted.count,
        queued: queued.map((q) => q.object_path),
        pathA,
        pathB,
      };
    });
    expect(result.deleted).toBe(2);
    expect(result.queued).toEqual([result.pathA, result.pathB].sort());
  });
});

/**
 * Migration 149 (support desk C, R1): the macro table.
 *
 * Same shape of proof as 148 above. The load-bearing assertion is the EXACT
 * member parity between `support_macros_category_check` and
 * `SupportCategorySchema`: a free-text category column passes any "it
 * inserts" test, and so does a CHECK that silently omits `feedback`. Parity
 * in both directions fails both.
 */

/** A named CHECK constraint's definition, as Postgres prints it. */
async function namedCheckDef(table: string, conname: string): Promise<string> {
  const rows = await sql<Array<{ def: string }>>`
    SELECT pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    WHERE c.conrelid = ${table}::regclass
      AND c.contype = 'c'
      AND c.conname = ${conname}
  `;
  expect({ conname, found: rows.length }).toEqual({ conname, found: 1 });
  return rows[0]!.def;
}

/** The quoted members of an `= ANY (ARRAY[...])` list inside a CHECK. */
function quotedMembers(def: string): string[] {
  return [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!);
}

describe('migration 149 is idempotent', () => {
  test('applies a second time, the way the runner applies it, without error', async () => {
    const file = join(
      import.meta.dir,
      '..',
      'migrations',
      '149_support_macros.sql',
    );
    const content = await readFile(file, 'utf-8');
    // One transaction, as the connecting user: the same shape as the 148
    // case above, and for the same reason.
    await sql.begin(async (tx) => {
      // sql-injection-ignore: the migration file from version control
      await tx.unsafe(content);
    });
    const [{ count }] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM pg_tables
      WHERE schemaname = 'public' AND tablename = 'support_macros'
    `;
    expect(count).toBe(1);
  });
});

describe('support_macros ownership, privileges and index (R1)', () => {
  test('the table is owned by db_owner', async () => {
    const rows = await sql<Array<{ tableowner: string }>>`
      SELECT tableowner FROM pg_tables
      WHERE schemaname = 'public' AND tablename = 'support_macros'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tableowner).toBe('db_owner');
  });

  test('db_app holds CRUD on support_macros', async () => {
    for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const [{ ok }] = await sql<Array<{ ok: boolean }>>`
        SELECT has_table_privilege('db_app', 'support_macros', ${priv}) AS ok
      `;
      expect({ priv, ok }).toEqual({ priv, ok: true });
    }
  });

  test('idx_support_macros_category exists on (category)', async () => {
    const rows = await sql<Array<{ indexname: string; indexdef: string }>>`
      SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'support_macros'
        AND indexname = 'idx_support_macros_category'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.indexdef).toContain('(category)');
  });

  test('created_by and updated_by are ON DELETE SET NULL to users(id)', async () => {
    const rows = await sql<Array<{ def: string; conname: string }>>`
      SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid = 'support_macros'::regclass AND contype = 'f'
      ORDER BY conname
    `;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.def).toContain('REFERENCES users(id) ON DELETE SET NULL');
    }
    expect(rows.map((r) => r.def)).toEqual([
      'FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL',
      'FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL',
    ]);
  });
});

/**
 * The whitespace set migration 149 trims by, exactly as Postgres renders it
 * back: space, tab, newline, carriage return, form feed, vertical tab.
 */
const TRIM_SET = ' \t\n\r\f\v';

describe('the support_macros CHECKs carry the shared bounds (R1, S4)', () => {
  test('the category CHECK members are EXACTLY SupportCategorySchema, in order', async () => {
    const def = await namedCheckDef(
      'support_macros',
      'support_macros_category_check',
    );
    // Nullable by design (S4): a NULL macro is global, so the constraint is
    // `category IS NULL OR category = ANY (...)`, not a bare member list.
    expect(def).toContain('category IS NULL');
    expect(quotedMembers(def)).toEqual([...SUPPORT_CATEGORIES]);
  });

  test('a NULL category inserts (global macro); a category outside the set is refused', async () => {
    const inserted = await rolledBack(async (tx) => {
      // row-security-ignore: staff-only table, probe row removed by rollback
      const rows = await tx<Array<{ category: string | null }>>`
        INSERT INTO support_macros (category, title, body, created_by, updated_by)
        VALUES (NULL, 'Global macro', 'Applies to every ticket.', ${userId}, ${userId})
        RETURNING category
      `;
      return rows[0]!.category;
    });
    expect(inserted).toBeNull();

    const err = await errorOf(() =>
      rolledBack(async (tx) => {
        // row-security-ignore: staff-only table, probe row removed by rollback
        await tx`
          INSERT INTO support_macros (category, title, body)
          VALUES ('spam', 'Not a category', 'body')
        `;
      }),
    );
    expect(err.message).toContain('support_macros_category_check');
  });

  test('every SupportCategorySchema member inserts', async () => {
    const stored = await rolledBack(async (tx) => {
      const seen: string[] = [];
      for (const category of SUPPORT_CATEGORIES) {
        // row-security-ignore: staff-only table, probe rows removed by rollback
        const rows = await tx<Array<{ category: string }>>`
          INSERT INTO support_macros (category, title, body)
          VALUES (${category}, ${'Macro for ' + category}, 'body')
          RETURNING category
        `;
        seen.push(rows[0]!.category);
      }
      return seen;
    });
    expect(stored).toEqual([...SUPPORT_CATEGORIES]);
  });

  test('title is 1..80 and body is 1..SUPPORT_MESSAGE_MAX, at the boundary', async () => {
    // btrim with an EXPLICIT character set, because `macroTitle`/`macroBody`
    // are `z.string().trim().min(1).max(n)` and Zod trims BEFORE it bounds.
    // Two holes this closes, both found by the branch review: a CHECK on the
    // untrimmed value admits a whitespace-only title that Zod refuses, and a
    // bare `btrim(x)` strips SPACES ONLY, so a tab-only title would still
    // have slipped through. The blast radius of one such row is the whole
    // library: `MacroListSchema` fails to parse, so the macro manager AND the
    // composer's picker go blank rather than dropping the one bad macro.
    const trimmed = (column: string) =>
      `char_length(btrim(${column}, '${TRIM_SET}'::text))`;
    expect(
      await namedCheckDef('support_macros', 'support_macros_title_check'),
    ).toBe(
      `CHECK (((${trimmed('title')} >= 1) AND (${trimmed('title')} <= 80)))`,
    );
    expect(
      await namedCheckDef('support_macros', 'support_macros_body_check'),
    ).toBe(
      `CHECK (((${trimmed('body')} >= 1) AND (${trimmed('body')} <= ${SUPPORT_MESSAGE_MAX})))`,
    );

    // The longest accepted title and body go in.
    const ok = await rolledBack(async (tx) => {
      // row-security-ignore: staff-only table, probe row removed by rollback
      const rows = await tx<Array<{ n: number }>>`
        INSERT INTO support_macros (title, body)
        VALUES (${'a'.repeat(MACRO_TITLE_MAX)}, ${'b'.repeat(SUPPORT_MESSAGE_MAX)})
        RETURNING char_length(title) AS n
      `;
      return rows[0]!.n;
    });
    expect(ok).toBe(MACRO_TITLE_MAX);

    for (const [conname, title, body] of [
      ['support_macros_title_check', 'a'.repeat(MACRO_TITLE_MAX + 1), 'body'],
      ['support_macros_title_check', '', 'body'],
      // The whitespace-only pair is why the CHECK trims: Zod refuses both,
      // and before the branch review the untrimmed CHECK let them through a
      // direct SQL write, which then broke every read of the library.
      ['support_macros_title_check', '   ', 'body'],
      [
        'support_macros_body_check',
        'title',
        'b'.repeat(SUPPORT_MESSAGE_MAX + 1),
      ],
      ['support_macros_body_check', 'title', ''],
      ['support_macros_body_check', 'title', ' \t\n '],
    ] as const) {
      const err = await errorOf(() =>
        rolledBack(async (tx) => {
          // row-security-ignore: staff-only table, probe row removed by rollback
          await tx`
            INSERT INTO support_macros (title, body) VALUES (${title}, ${body})
          `;
        }),
      );
      expect({ conname, message: err.message.includes(conname) }).toEqual({
        conname,
        message: true,
      });
    }
  });
});
