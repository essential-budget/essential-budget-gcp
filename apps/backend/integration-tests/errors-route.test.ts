/**
 * `/api/errors` over HTTP, as the app calls it (in-app error log, slice B.1;
 * requirements R6 to R8; docs/core-platform/features/error-log/README.md,
 * "Routes").
 *
 * Two authenticated users, A and B, through the real `requireAuth` (emulator
 * tokens) and the real repository against the real table:
 *
 *   - R6: POST as A with a note creates ONE row whose `user_id` is A's
 *     PostgreSQL id (asserted in the database, not from the response), with
 *     the note trimmed and `user_reported = true`; the automatic shape (no
 *     new fields, milestone decision D2) creates a row that reads back as
 *     `user_note NULL, user_reported false`.
 *   - R8: GET as A returns A's rows, newest first, with the note, and NEVER
 *     the row created for B; GET as B returns B's and never A's.
 *   - Both methods answer 401 without a token; `limit=500` returns at most
 *     200 (the definer clamps); `limit=1` returns exactly the newest row;
 *     `limit=2147483647` (the int32 maximum) reaches the function and is
 *     clamped like any other value; `limit=2147483648` and `limit=1e10`
 *     (integers PostgreSQL's `integer` cannot hold) are the standard 400,
 *     not the 500 an out-of-range value at the function used to produce;
 *     `limit=abc` is a 400.
 *
 * Every row this file creates carries a per-run marker in `error_message`
 * (`e2e-b1-<Date.now()>`), so rows left by other tests or earlier runs can
 * neither satisfy nor spoil an assertion, and `afterAll` deletes the rows and
 * the two users. The database assertions use the backend's own `sql` client
 * (`src/db/config`), the `frontend-errors.test.ts` idiom: the integration
 * runner points `DATABASE_URL` at the test database before the server and the
 * tests start, so both read the same rows. The connecting user bypasses row
 * security locally (table owner / superuser), which is what lets the test
 * read the rows back directly; the `db_app`-role proof that the production
 * role can read them through the definer is `frontend-errors.test.ts`.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import type {
  FrontendError,
  FrontendErrorListResponse,
} from '@my-eb-app/shared/schemas';
import { sql } from '../src/db/config';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';

const RUN = `e2e-b1-${Date.now()}`;

let userA: TestUser;
let userB: TestUser;
let pgUserA: string;
let pgUserB: string;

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

interface StoredRow {
  user_id: string;
  user_note: string | null;
  user_reported: boolean;
}

/** The rows this run wrote with the given tag, read straight from the table. */
async function storedRows(tag: string): Promise<StoredRow[]> {
  // row-security-ignore: a test-side read of the rows this file just created,
  // filtered by this run's marker; the connecting test user bypasses the
  // policy (see the file header).
  return sql<StoredRow[]>`
    SELECT user_id, user_note, user_reported
    FROM frontend_errors
    WHERE error_message = ${`${RUN} ${tag}`}
  `;
}

async function pgUserIdFor(user: TestUser): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>`
    SELECT id FROM users WHERE firebase_uid = ${user.uid}
  `;
  if (!row) throw new Error(`no users row for ${user.uid}`);
  return row.id;
}

function postAs(user: TestUser | undefined, body: FrontendError) {
  return apiRequest<{ success?: boolean; error?: string }>({
    method: 'POST',
    path: '/api/errors',
    user,
    body,
    testName: 'errors-route-post',
  });
}

function getAs(user: TestUser | undefined, query = '') {
  return apiRequest<FrontendErrorListResponse | { error?: string }>({
    method: 'GET',
    path: `/api/errors${query}`,
    user,
    testName: 'errors-route-get',
  });
}

/** This run's rows out of a GET body, in the order the server returned them. */
function mine(body: FrontendErrorListResponse) {
  return body.errors.filter((e) => e.error_message.startsWith(RUN));
}

beforeAll(async () => {
  userA = await createTestUser({ displayName: 'Error Log A' });
  userB = await createTestUser({ displayName: 'Error Log B' });
});

afterAll(async () => {
  await sql`DELETE FROM frontend_errors WHERE error_message LIKE ${RUN + '%'}`;
  await sql`DELETE FROM users WHERE firebase_uid IN (${userA.uid}, ${userB.uid})`;
  await cleanupTestUsers([userA, userB]);
});

describe('POST /api/errors', () => {
  test("R6: a report as A stores one row under A's pg user id with the trimmed note and user_reported = true", async () => {
    const res = await postAs(
      userA,
      payload('a-report', {
        user_note: '  I was renaming a category  ',
        user_reported: true,
      }),
    );
    expect(res.status).toBe(201);
    expect(res.data).toEqual({ success: true });

    // The first authenticated request created A's users row; read its id
    // back now so the assertion is against the database, not the token.
    pgUserA = await pgUserIdFor(userA);

    const rows = await storedRows('a-report');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      user_id: pgUserA,
      user_note: 'I was renaming a category',
      user_reported: true,
    });
  });

  test('D2: the automatic shape (no new fields) stores user_note NULL and user_reported false', async () => {
    const res = await postAs(userA, payload('a-automatic'));
    expect(res.status).toBe(201);

    const rows = await storedRows('a-automatic');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      user_id: pgUserA,
      user_note: null,
      user_reported: false,
    });
  });

  test("a report as B stores under B's pg user id, never A's", async () => {
    const res = await postAs(
      userB,
      payload('b-report', { user_note: 'B typed this', user_reported: true }),
    );
    expect(res.status).toBe(201);

    pgUserB = await pgUserIdFor(userB);
    expect(pgUserB).not.toBe(pgUserA);

    const rows = await storedRows('b-report');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(pgUserB);
  });

  test('without a token answers 401 and stores nothing', async () => {
    const res = await postAs(undefined, payload('unauthenticated'));
    expect(res.status).toBe(401);
    expect(await storedRows('unauthenticated')).toHaveLength(0);
  });

  test('a note longer than 2000 characters answers 400 and stores nothing', async () => {
    const res = await postAs(
      userA,
      payload('too-long', { user_note: 'x'.repeat(2001), user_reported: true }),
    );
    expect(res.status).toBe(400);
    expect(await storedRows('too-long')).toHaveLength(0);
  });
});

describe('GET /api/errors', () => {
  test("R8: A reads A's rows, newest first, with the note, and never B's", async () => {
    const res = await getAs(userA);
    expect(res.status).toBe(200);
    const body = res.data as FrontendErrorListResponse;

    const rows = mine(body);
    expect(rows.map((r) => r.error_message)).toEqual([
      `${RUN} a-automatic`,
      `${RUN} a-report`,
    ]);

    const report = rows.find((r) => r.error_message.endsWith('a-report'))!;
    expect(report.user_note).toBe('I was renaming a category');
    expect(report.user_reported).toBe(true);
    expect(report.error_stack).toContain('at BudgetPage');
    expect(typeof report.created_at).toBe('string');
    expect(new Date(report.created_at).toISOString()).toBe(report.created_at);

    const automatic = rows.find((r) =>
      r.error_message.endsWith('a-automatic'),
    )!;
    expect(automatic.user_note).toBeNull();
    expect(automatic.user_reported).toBe(false);

    // Cross-user: B's row, and B's note, are absent from A's list entirely
    // (not just from this run's filtered view).
    expect(body.errors.some((e) => e.error_message.endsWith('b-report'))).toBe(
      false,
    );
    expect(body.errors.some((e) => e.user_note === 'B typed this')).toBe(false);
  });

  test("R8: B reads B's row and never A's", async () => {
    const res = await getAs(userB);
    expect(res.status).toBe(200);
    const body = res.data as FrontendErrorListResponse;

    const rows = mine(body);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.error_message).toBe(`${RUN} b-report`);
    expect(rows[0]!.user_note).toBe('B typed this');
    expect(body.errors.some((e) => e.error_message.includes(' a-'))).toBe(
      false,
    );
  });

  test('limit=1 returns exactly the newest row', async () => {
    const res = await getAs(userA, '?limit=1');
    expect(res.status).toBe(200);
    const body = res.data as FrontendErrorListResponse;
    expect(body.errors).toHaveLength(1);
    expect(body.errors[0]!.error_message).toBe(`${RUN} a-automatic`);
  });

  test('limit=500 returns at most 200 (the definer clamps)', async () => {
    const res = await getAs(userA, '?limit=500');
    expect(res.status).toBe(200);
    const body = res.data as FrontendErrorListResponse;
    expect(body.errors.length).toBeLessThanOrEqual(200);
    expect(body.errors.length).toBeGreaterThanOrEqual(2);
  });

  test('a non-numeric limit answers 400', async () => {
    const res = await getAs(userA, '?limit=abc');
    expect(res.status).toBe(400);
    expect((res.data as { error?: string }).error).toBe('Invalid input');
  });

  test('limit=2147483647 (the int32 maximum) reaches the function and is clamped to at most 200', async () => {
    const res = await getAs(userA, '?limit=2147483647');
    expect(res.status).toBe(200);
    const body = res.data as FrontendErrorListResponse;
    expect(body.errors.length).toBeLessThanOrEqual(200);
    expect(body.errors.length).toBeGreaterThanOrEqual(2);
  });

  test('a limit outside the int32 range answers 400, never a 500 from the function', async () => {
    for (const raw of ['2147483648', '1e10', '-2147483649']) {
      const res = await getAs(userA, `?limit=${raw}`);
      expect(res.status).toBe(400);
      expect((res.data as { error?: string }).error).toBe('Invalid input');
    }
  });

  test('without a token answers 401', async () => {
    const res = await getAs(undefined);
    expect(res.status).toBe(401);
  });
});
