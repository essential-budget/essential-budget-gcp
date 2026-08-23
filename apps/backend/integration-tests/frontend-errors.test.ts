/**
 * The `db_app`-role proof for the frontend error read path (in-app error log,
 * slice A.2; requirements R6 to R8; migration 146).
 *
 * `frontend_errors` is the only table in the schema with row-level security
 * enabled, and its SELECT policy is keyed on a setting the application never
 * sets. Locally the connecting user owns the table (or is a superuser) and
 * bypasses the policy, so a plain `SELECT ... WHERE user_id = $1` returns rows
 * on every developer machine and in CI; in production the runtime role is
 * `db_app`, which does not bypass it, and the same select returns ZERO rows,
 * silently. A test that does not switch roles therefore proves nothing about
 * production.
 *
 * So this test runs its reads inside one transaction under `SET LOCAL ROLE
 * db_app` and FIRST asserts the trap: the naive select returns zero rows. If
 * that assertion ever fails (rows come back under `db_app`), the local role
 * setup has changed and the rest of the file would pass vacuously, so it fails
 * loudly instead. Only then does it assert the fix: the SECURITY DEFINER
 * function returns the caller's rows, newest first, with the new columns, and
 * none of another user's (R8); its limit clamps to 1..200; a RETURNING-free
 * insert through the repository succeeds under the same role; and a row
 * created without the new fields reads back as `user_note NULL,
 * user_reported false` (D2).
 *
 * DB-direct (real Postgres; no HTTP, no emulator), the `home-recent-rls`
 * shape: two users inserted straight into `users`, rows written through the
 * repository. Every row carries a per-run marker in `error_message` and
 * `afterAll` deletes the rows and the users, because the route integration
 * test (B.1) runs against the same database.
 *
 * Environment: `db_app` must exist and the connecting user must be able to
 * `SET ROLE` to it. `reset-e2e-db.sh` (which the integration runner uses for
 * the test database) and `reset-local-db.sh` both create the role and grant
 * it to the connecting user. If the switch fails ("role does not exist" /
 * "permission denied to set role"), the fix is the environment, never
 * dropping the switch from this test.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';
import { createFrontendErrorRepository } from '../src/repositories/frontend-error.repository';
import type { FrontendError } from '@my-eb-app/shared/schemas';

const RUN = `e2e-a2-${Date.now()}`;
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const EMAIL = (label: string) => `frontend-errors-${label}-${RUN}@example.com`;

let userA: string;
let userB: string;

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${EMAIL(label)})
  `;
  return id;
}

/** A payload whose message carries this run's marker. */
function payload(
  tag: string,
  extra: Partial<FrontendError> = {},
): FrontendError {
  return {
    error_name: 'TypeError',
    error_message: `${RUN} ${tag}`,
    error_stack: `TypeError: ${tag}\n    at BudgetPage`,
    component_stack: null,
    url: 'https://app.example.com/budgets/abc',
    user_agent: 'integration-test',
    app_version: '0.0.0-test',
    ...extra,
  };
}

const repo = createFrontendErrorRepository();

beforeAll(async () => {
  userA = await makeUser('a');
  userB = await makeUser('b');

  // Three rows for A, written oldest to newest so "newest first" is testable
  // without depending on sub-millisecond ordering: each gets its own
  // created_at by a short wait.
  await repo.create(userA, payload('a-first', { user_reported: false }));
  await new Promise((r) => setTimeout(r, 15));
  await repo.create(
    userA,
    payload('a-second', {
      user_note: '  I was saving a budget  ',
      user_reported: true,
    }),
  );
  await new Promise((r) => setTimeout(r, 15));
  // The automatic payload: neither new field present (D2).
  await repo.create(userA, payload('a-third-automatic'));

  // One row for B, with a note, so a cross-user leak would carry visible
  // content and not just a count.
  await repo.create(
    userB,
    payload('b-only', { user_note: 'B typed this', user_reported: true }),
  );
});

afterAll(async () => {
  await sql`DELETE FROM frontend_errors WHERE error_message LIKE ${RUN + '%'}`;
  await sql`DELETE FROM users WHERE id IN (${userA}, ${userB})`;
});

describe('under SET LOCAL ROLE db_app (the production runtime role)', () => {
  test('the trap: a naive select returns zero rows, so the policy is live for db_app', async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE db_app`;

      // row-security-ignore: this IS the row-security probe. It is scoped to
      // user_id on purpose and must return ZERO rows under db_app; rows here
      // would mean the local role setup no longer mirrors production and
      // every assertion below would be vacuous.
      const [{ count }] = await tx<Array<{ count: string }>>`
        SELECT count(*)::text AS count
        FROM frontend_errors
        WHERE user_id = ${userA}::uuid
      `;
      expect(Number(count)).toBe(0);
    });
  });

  test("the fix: the definer returns A's rows, newest first, with the new columns", async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE db_app`;

      const rows = await tx<
        Array<{
          id: string;
          error_message: string;
          error_stack: string | null;
          user_note: string | null;
          user_reported: boolean;
          created_at: Date;
        }>
      >`SELECT * FROM fn_frontend_errors_for_user(${userA}::uuid, 50)`;

      const mine = rows.filter((r) => r.error_message.startsWith(RUN));
      expect(mine).toHaveLength(3);
      // Exactly A's three, and every row returned is A's (no leak, no
      // stranger's rows from another test).
      expect(rows).toHaveLength(3);

      expect(mine.map((r) => r.error_message)).toEqual([
        `${RUN} a-third-automatic`,
        `${RUN} a-second`,
        `${RUN} a-first`,
      ]);
      for (let i = 1; i < mine.length; i++) {
        expect(mine[i - 1]!.created_at.getTime()).toBeGreaterThanOrEqual(
          mine[i]!.created_at.getTime(),
        );
      }

      // The reported row: note trimmed, flag true. Stacks come back (they
      // are the caller's own).
      const reported = mine.find((r) => r.error_message.endsWith('a-second'))!;
      expect(reported.user_note).toBe('I was saving a budget');
      expect(reported.user_reported).toBe(true);
      expect(reported.error_stack).toContain('at BudgetPage');

      // D2: the automatic payload reads back as "not a report".
      const automatic = mine.find((r) =>
        r.error_message.endsWith('a-third-automatic'),
      )!;
      expect(automatic.user_note).toBeNull();
      expect(automatic.user_reported).toBe(false);
    });
  });

  test("R8: the definer for B returns none of A's rows, and B's own note only to B", async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE db_app`;

      const forB = await tx<
        Array<{ error_message: string; user_note: string | null }>
      >`SELECT * FROM fn_frontend_errors_for_user(${userB}::uuid, 50)`;
      expect(forB).toHaveLength(1);
      expect(forB[0]!.error_message).toBe(`${RUN} b-only`);
      expect(forB[0]!.user_note).toBe('B typed this');
      expect(forB.some((r) => r.error_message.startsWith(`${RUN} a-`))).toBe(
        false,
      );

      const forA = await tx<
        Array<{ error_message: string; user_note: string | null }>
      >`SELECT * FROM fn_frontend_errors_for_user(${userA}::uuid, 50)`;
      expect(forA.some((r) => r.user_note === 'B typed this')).toBe(false);
      expect(forA.some((r) => r.error_message.endsWith('b-only'))).toBe(false);
    });
  });

  test('p_limit clamps: 0 -> 1, 1000 -> at most 200, NULL -> 50', async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE db_app`;

      const zero = await tx<
        Array<{ id: string }>
      >`SELECT id FROM fn_frontend_errors_for_user(${userA}::uuid, 0)`;
      expect(zero).toHaveLength(1);

      const one = await tx<
        Array<{ id: string }>
      >`SELECT id FROM fn_frontend_errors_for_user(${userA}::uuid, 1)`;
      expect(one).toHaveLength(1);

      // A has 3 rows, so the visible effect of 1000 is "all 3"; the clamp
      // itself (200) is asserted by the planner-independent bound below.
      const thousand = await tx<
        Array<{ id: string }>
      >`SELECT id FROM fn_frontend_errors_for_user(${userA}::uuid, 1000)`;
      expect(thousand).toHaveLength(3);
      expect(thousand.length).toBeLessThanOrEqual(200);

      const nulled = await tx<
        Array<{ id: string }>
      >`SELECT id FROM fn_frontend_errors_for_user(${userA}::uuid, NULL)`;
      expect(nulled).toHaveLength(3);
    });
  });

  test('the 200 clamp, with more than 200 rows to clamp', async () => {
    // 205 rows for a third, throwaway user, written in one statement so the
    // test does not pay 205 round trips; the definer must return 200 of them.
    const userC = await makeUser('c');
    try {
      const messages = Array.from({ length: 205 }, (_, i) => `${RUN} c-${i}`);
      await sql`
        INSERT INTO frontend_errors (user_id, error_name, error_message, url)
        SELECT ${userC}::uuid, 'Error', m, 'https://app.example.com/'
        FROM unnest(${messages}::text[]) AS m
      `;
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE db_app`;
        const rows = await tx<
          Array<{ id: string }>
        >`SELECT id FROM fn_frontend_errors_for_user(${userC}::uuid, 1000)`;
        expect(rows).toHaveLength(200);
      });
    } finally {
      await sql`DELETE FROM users WHERE id = ${userC}`;
    }
  });

  test('the RETURNING-free insert succeeds under db_app (the write path production takes)', async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE db_app`;
      const txRepo = createFrontendErrorRepository({ transactionClient: tx });

      // Would throw "new row violates row-level security policy" if the
      // statement carried RETURNING; it does not, so it succeeds.
      await txRepo.create(
        userA,
        payload('a-under-db-app', { user_note: 'x', user_reported: true }),
      );

      // And the definer sees it at once, at the top (newest first).
      const rows = await tx<
        Array<{ error_message: string }>
      >`SELECT error_message FROM fn_frontend_errors_for_user(${userA}::uuid, 50)`;
      expect(rows[0]!.error_message).toBe(`${RUN} a-under-db-app`);
      expect(rows).toHaveLength(4);
    });
  });
});

describe('through the repository (outside the role switch)', () => {
  test('listForUser maps created_at to an ISO string and returns the wire shape', async () => {
    const rows = await repo.listForUser(userA, 50);
    const mine = rows.filter((r) => r.error_message.startsWith(RUN));
    expect(mine.length).toBeGreaterThanOrEqual(3);
    for (const row of mine) {
      expect(typeof row.created_at).toBe('string');
      expect(new Date(row.created_at).toISOString()).toBe(row.created_at);
      expect(row).toEqual({
        id: expect.any(String),
        error_name: 'TypeError',
        error_message: expect.stringContaining(RUN),
        error_stack: expect.any(String),
        component_stack: null,
        url: 'https://app.example.com/budgets/abc',
        user_agent: 'integration-test',
        app_version: '0.0.0-test',
        user_note: row.user_note,
        user_reported: row.user_reported,
        created_at: row.created_at,
      });
    }
    // Never B's row.
    expect(rows.some((r) => r.error_message.endsWith('b-only'))).toBe(false);
  });
});

/**
 * Migration 147 (D-101): the 90-day retention. `fn_cleanup_old_frontend_errors`
 * was a plain plpgsql function on a table whose row security has no DELETE
 * policy, so under `db_app` it deleted nothing (the pre-147 probe: a 100-day
 * old row, `SET LOCAL ROLE db_app; SELECT fn_cleanup_old_frontend_errors()`,
 * 0 deleted, the row still there; as the owner, 1). 147 re-creates it as
 * SECURITY DEFINER owned by db_owner. Same shape as the read-path tests above:
 * the trap first (a naive DELETE under db_app touches zero rows), then the fix
 * (the definer deletes the old row and keeps the fresh one), in ONE
 * transaction that is rolled back so the retention sweep never persists
 * against the shared database and nothing this block writes survives it.
 */
describe('fn_cleanup_old_frontend_errors under db_app (migration 147)', () => {
  test('the definer deletes a 100-day-old row and keeps a fresh one under SET LOCAL ROLE db_app (rolled back)', async () => {
    const OLD = `${RUN} retention-old`;
    const FRESH = `${RUN} retention-fresh`;
    class Rollback extends Error {}

    await sql
      .begin(async (tx) => {
        // (a) As the connecting user (owner, bypasses the policy): one row
        // dated past the 90-day window and one fresh row, both for the test
        // user and both carrying this run's marker.
        await tx`
          INSERT INTO frontend_errors (user_id, error_name, error_message, url, created_at)
          VALUES (${userA}::uuid, 'Error', ${OLD}, 'https://app.example.com/', now() - interval '100 days')
        `;
        await tx`
          INSERT INTO frontend_errors (user_id, error_name, error_message, url)
          VALUES (${userA}::uuid, 'Error', ${FRESH}, 'https://app.example.com/')
        `;

        // (b) The production runtime role, for everything that follows.
        await tx`SET LOCAL ROLE db_app`;

        // The trap: with row security enabled and no DELETE policy, a plain
        // DELETE under db_app is default-deny and affects zero rows. This is
        // what the pre-147 function body did, and it is why the assertion
        // below is not vacuous.
        // row-security-ignore: this IS the row-security probe, scoped to this
        // run's own marker; it must affect ZERO rows under db_app.
        const naive = await tx`
          DELETE FROM frontend_errors WHERE error_message = ${OLD}
        `;
        expect(naive.count).toBe(0);

        // (c) The definer runs the same DELETE as the table owner.
        const [{ deleted }] = await tx<
          Array<{ deleted: number }>
        >`SELECT fn_cleanup_old_frontend_errors() AS deleted`;
        expect(deleted).toBeGreaterThanOrEqual(1);

        // (d) Read back through the definer read path, still under db_app:
        // the old row is gone, the fresh one remains.
        const rows = await tx<
          Array<{ error_message: string }>
        >`SELECT error_message FROM fn_frontend_errors_for_user(${userA}::uuid, 200)`;
        const messages = rows.map((r) => r.error_message);
        expect(messages).not.toContain(OLD);
        expect(messages).toContain(FRESH);

        throw new Rollback();
      })
      .catch((e) => {
        if (!(e instanceof Rollback)) throw e;
      });

    // Nothing leaked: the rollback took the two rows and the sweep with it.
    const after = await sql<Array<{ error_message: string }>>`
      SELECT error_message FROM frontend_errors
      WHERE error_message IN (${OLD}, ${FRESH})
    `;
    expect(after).toHaveLength(0);
  });

  test('the catalog says why: SECURITY DEFINER, owned by db_owner, search_path pinned', async () => {
    const [fn] = await sql<
      Array<{ prosecdef: boolean; owner: string; config: string[] | null }>
    >`
      SELECT prosecdef, pg_get_userbyid(proowner) AS owner, proconfig AS config
      FROM pg_proc
      WHERE proname = 'fn_cleanup_old_frontend_errors'
        AND pronamespace = 'public'::regnamespace
    `;
    expect(fn).toBeDefined();
    expect(fn!.prosecdef).toBe(true);
    expect(fn!.owner).toBe('db_owner');
    expect(fn!.config).toEqual(['search_path=public, pg_temp']);
  });
});
