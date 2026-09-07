/**
 * `/api/admin/support/macros` against the running backend (support desk C,
 * slice A.2; milestone R2, R3; migration 149). The unit tests prove the
 * wiring with fakes; this file proves what no fake can claim: the real
 * `requireAdminKey` -> `requireAuth` -> `requireStaff` chain on all four
 * macro routes, the real Postgres statements with the staff `EXISTS`
 * embedded in each of them, and the table's own CHECK constraints as the
 * backstop behind Zod.
 *
 *   - THE CHAIN on every macro route: neither token nor key ->
 *     `ADMIN_KEY_REQUIRED` (which also pins the mount order: the macro routes
 *     ride on the SAME router as the seven of A1, so a stranger's wildcard
 *     `requireAuth` would otherwise have answered `AUTH_REQUIRED` first); the
 *     key without a token -> `AUTH_REQUIRED`; the key with a non-staff token
 *     -> `NOT_STAFF` and nothing written; the key with the staff token ->
 *     200/201/204.
 *   - THE ROUND TRIP: create -> list -> patch -> delete, each against real
 *     rows, with the response parsed by the shared schema every time.
 *   - `updated_by` IS THE CALLER on the create and on the patch (R2), read
 *     back from the table, because it is the one column the API never
 *     returns and so the only place a wrong value could hide.
 *   - A NULL CATEGORY is a global macro (S4), and `category: null` in a patch
 *     is a real edit that makes a category-scoped macro global - the wrong
 *     implementation (`COALESCE`) leaves it unchanged and fails here.
 *   - THE BOUNDS at the API: Zod refuses an 81-character title, a
 *     5001-character body and an empty patch with `400 Invalid input` before
 *     any SQL, and the 80/5000 boundaries pass end to end. The table's own
 *     CHECKs are the backstop behind that, and they are NOT re-proved here:
 *     `support-schema.test.ts` (slice A.1) already asserts every one of them
 *     DB-direct by constraint name, in a rolled-back transaction. Asserting
 *     them twice would be duplication, and the copy would be the weaker of
 *     the two.
 *   - A REVOKE takes the whole library away mid-session: after
 *     `fn_set_staff(email, false, ...)` the very next macro request is
 *     `NOT_STAFF`.
 *
 * Runs under `bun run test:integration` (the distributed runner exports
 * `ADMIN_API_KEY` as the dev placeholder to the backend instances and to
 * this process; `NODE_ENV=test` keeps bun from loading `.env.local`).
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import type { Macro, MacroList, MacroResponse } from '@my-eb-app/admin-shared';
import {
  MACRO_TITLE_MAX,
  MacroListSchema,
  MacroResponseSchema,
} from '@my-eb-app/admin-shared';
import { SUPPORT_MESSAGE_MAX } from '@my-eb-app/shared/schemas/support';
import { sql } from '../src/db/config';
import {
  cleanupTestUsers,
  createTestUser,
  type TestUser,
} from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';

const RUN = randomUUID().slice(0, 8);
const BASE = '/api/admin/support';

/**
 * The dev placeholder the distributed runner exports to the backend
 * instances and to this process. Not a secret.
 */
const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'local-dev-admin-key';
const KEYED = { 'X-Admin-Key': ADMIN_KEY };

/** The staff member who owns the library, and a plain user who may not see it. */
let staff: TestUser;
let outsider: TestUser;
let pgStaff: string;
let pgOutsider: string;

/** Every macro this run created, swept in `afterAll` whatever failed. */
const createdMacroIds: string[] = [];

/** The refusal envelope's fields, all optional so a success body types too. */
interface ErrorBody {
  error?: string;
  code?: string;
  details?: unknown;
}

interface MacroRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
}

/** One request per macro route, with an id that needs no fixture. */
function everyMacroRoute(id: string): MacroRequest[] {
  return [
    { method: 'GET', path: `${BASE}/macros` },
    {
      method: 'POST',
      path: `${BASE}/macros`,
      body: { title: `chain probe ${RUN}`, body: 'nothing may be written' },
    },
    {
      method: 'PATCH',
      path: `${BASE}/macros/${id}`,
      body: { title: 'chain probe' },
    },
    { method: 'DELETE', path: `${BASE}/macros/${id}` },
  ];
}

function macroCall<T = unknown>(
  user: TestUser | undefined,
  request: MacroRequest,
  headers: Record<string, string> = KEYED,
) {
  return apiRequest<T & ErrorBody>({
    method: request.method,
    path: request.path,
    body: request.body,
    user,
    headers,
    testName: 'support-macros',
  });
}

const listMacros = () =>
  macroCall<MacroList>(staff, { method: 'GET', path: `${BASE}/macros` });

const createMacro = (body: unknown) =>
  macroCall<MacroResponse>(staff, {
    method: 'POST',
    path: `${BASE}/macros`,
    body,
  });

const patchMacro = (id: string, body: unknown) =>
  macroCall<MacroResponse>(staff, {
    method: 'PATCH',
    path: `${BASE}/macros/${id}`,
    body,
  });

const deleteMacro = (id: string) =>
  macroCall(staff, { method: 'DELETE', path: `${BASE}/macros/${id}` });

/** Creates a macro through the API and remembers it for the sweep. */
async function makeMacro(body: unknown): Promise<Macro> {
  const res = await createMacro(body);
  expect(res.status, JSON.stringify(res.data)).toBe(201);
  const macro = (res.data as MacroResponse).macro;
  createdMacroIds.push(macro.id);
  return macro;
}

/** The two author columns, which the API never returns (R2). */
async function authorsOf(
  macroId: string,
): Promise<{ created_by: string | null; updated_by: string | null } | null> {
  const [row] = await sql<
    Array<{ created_by: string | null; updated_by: string | null }>
  >`
    SELECT created_by, updated_by FROM support_macros WHERE id = ${macroId}::uuid
  `;
  return row ?? null;
}

async function pgUserIdFor(user: TestUser): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>`
    SELECT id FROM users WHERE firebase_uid = ${user.uid}
  `;
  if (!row) throw new Error(`no users row for ${user.uid}`);
  return row.id;
}

beforeAll(async () => {
  staff = await createTestUser({ displayName: `Macro staff ${RUN}` });
  outsider = await createTestUser({ displayName: `Macro outsider ${RUN}` });

  // Both `users` rows are created by their first authenticated request; the
  // staff flag is set only after, so the "key + non-staff token" case is a
  // real refusal and not a fixture that was never flagged.
  const beforeFlag = await macroCall(staff, {
    method: 'GET',
    path: `${BASE}/macros`,
  });
  expect(beforeFlag.status).toBe(403);
  expect(beforeFlag.data as ErrorBody).toEqual({
    error: 'Staff access required',
    code: 'NOT_STAFF',
  });
  const outsiderProbe = await macroCall(outsider, {
    method: 'GET',
    path: `${BASE}/macros`,
  });
  expect(outsiderProbe.status).toBe(403);

  pgStaff = await pgUserIdFor(staff);
  pgOutsider = await pgUserIdFor(outsider);
  await sql`SELECT * FROM fn_set_staff(${staff.email}, true, 'c-a2-test', 'macro staff persona')`;
});

afterAll(async () => {
  if (createdMacroIds.length > 0) {
    await sql`DELETE FROM support_macros WHERE id = ANY(${createdMacroIds}::uuid[])`;
  }
  const ids = [pgStaff, pgOutsider].filter(Boolean);
  if (ids.length > 0) {
    await sql`DELETE FROM users WHERE id = ANY(${ids}::uuid[])`;
  }
  await sql`DELETE FROM staff_audit_log WHERE target_email = ${staff.email}`;
  await cleanupTestUsers([staff, outsider]);
});

describe('the chain on every macro route (R3, S5)', () => {
  const id = randomUUID();

  test('neither token nor key: 401 ADMIN_KEY_REQUIRED on all four (the key answers first, and it pins the mount order)', async () => {
    const responses = await Promise.all(
      everyMacroRoute(id).map((r) => macroCall(undefined, r, {})),
    );
    expect(responses).toHaveLength(4);
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data).toEqual({
        error: 'Unauthorized',
        code: 'ADMIN_KEY_REQUIRED',
      });
    }
  });

  test('the staff token without the key: 401 ADMIN_KEY_REQUIRED on all four', async () => {
    const responses = await Promise.all(
      everyMacroRoute(id).map((r) => macroCall(staff, r, {})),
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data.code).toBe('ADMIN_KEY_REQUIRED');
    }
  });

  test('a wrong key with the staff token is 401 ADMIN_KEY_REQUIRED too', async () => {
    const res = await macroCall(staff, everyMacroRoute(id)[0]!, {
      'X-Admin-Key': `${ADMIN_KEY}-wrong`,
    });
    expect(res.status).toBe(401);
    expect(res.data.code).toBe('ADMIN_KEY_REQUIRED');
  });

  test('the key without a token: 401 AUTH_REQUIRED on all four (the chain reached requireAuth)', async () => {
    const responses = await Promise.all(
      everyMacroRoute(id).map((r) => macroCall(undefined, r)),
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data.code).toBe('AUTH_REQUIRED');
    }
  });

  test('the key with a non-staff token: 403 NOT_STAFF on all four, and nothing was written', async () => {
    const responses = await Promise.all(
      everyMacroRoute(id).map((r) => macroCall(outsider, r)),
    );
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.data).toEqual({
        error: 'Staff access required',
        code: 'NOT_STAFF',
      });
    }
    const [count] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_macros
      WHERE title = ${`chain probe ${RUN}`}
    `;
    expect(count!.count).toBe(0);
  });
});

describe('the round trip: create, list, patch, delete (R2)', () => {
  test('a create is 201 { macro } parsed by the shared schema, with the caller as created_by AND updated_by', async () => {
    const res = await createMacro({
      category: 'payment',
      title: `Refund policy ${RUN}`,
      body: 'Refunds are processed within five working days.',
    });

    expect(res.status, JSON.stringify(res.data)).toBe(201);
    const parsed = MacroResponseSchema.safeParse(res.data);
    expect(parsed.success).toBe(true);
    const macro = (res.data as MacroResponse).macro;
    createdMacroIds.push(macro.id);
    expect(macro.category).toBe('payment');
    expect(macro.title).toBe(`Refund policy ${RUN}`);
    // The wire shape has no author field: a macro is team property, not a byline.
    expect(macro).not.toHaveProperty('createdBy');
    expect(macro).not.toHaveProperty('updatedBy');

    expect(await authorsOf(macro.id)).toEqual({
      created_by: pgStaff,
      updated_by: pgStaff,
    });
  });

  test('an omitted category is stored as null, and the list carries both kinds newest first', async () => {
    const global = await makeMacro({
      title: `Global greeting ${RUN}`,
      body: 'Thanks for writing in.',
    });
    expect(global.category).toBeNull();

    const res = await listMacros();
    expect(res.status).toBe(200);
    expect(MacroListSchema.safeParse(res.data).success).toBe(true);

    const macros = (res.data as MacroList).macros;
    const mine = macros.filter((m) => m.title.endsWith(RUN));
    expect(mine.map((m) => m.id)).toContain(global.id);
    // Newest first: this run's most recent creation leads its own subset.
    expect(mine[0]!.id).toBe(global.id);
  });

  test('a patch writes only the fields it carries, moves updated_at and re-stamps updated_by', async () => {
    const macro = await makeMacro({
      category: 'bug',
      title: `Patch me ${RUN}`,
      body: 'original body',
    });

    const res = await patchMacro(macro.id, { body: 'edited body' });

    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(MacroResponseSchema.safeParse(res.data).success).toBe(true);
    const after = (res.data as MacroResponse).macro;
    expect(after).toMatchObject({
      id: macro.id,
      category: 'bug',
      title: `Patch me ${RUN}`,
      body: 'edited body',
      createdAt: macro.createdAt,
    });
    expect(new Date(after.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(macro.updatedAt).getTime(),
    );
    expect(await authorsOf(macro.id)).toEqual({
      created_by: pgStaff,
      updated_by: pgStaff,
    });
  });

  test('category: null in a patch MAKES the macro global (a COALESCE would silently ignore it)', async () => {
    const macro = await makeMacro({
      category: 'account',
      title: `Make me global ${RUN}`,
      body: 'anyone can use this',
    });
    expect(macro.category).toBe('account');

    const res = await patchMacro(macro.id, { category: null });

    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect((res.data as MacroResponse).macro.category).toBeNull();

    const [row] = await sql<Array<{ category: string | null }>>`
      SELECT category FROM support_macros WHERE id = ${macro.id}::uuid
    `;
    expect(row!.category).toBeNull();
  });

  test('a delete is 204 and the row is gone; deleting it again is 404', async () => {
    const macro = await makeMacro({
      title: `Delete me ${RUN}`,
      body: 'temporary',
    });

    const gone = await deleteMacro(macro.id);
    expect(gone.status, JSON.stringify(gone.data)).toBe(204);

    const [count] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_macros WHERE id = ${macro.id}::uuid
    `;
    expect(count!.count).toBe(0);

    const again = await deleteMacro(macro.id);
    expect(again.status).toBe(404);
    expect(again.data).toEqual({ error: 'Macro not found', code: 'NOT_FOUND' });
  });

  test('an unknown id is 404 on both writes, and a malformed id is 404 too (never a 400)', async () => {
    const unknown = randomUUID();
    const patched = await patchMacro(unknown, { title: 'nope' });
    expect(patched.status).toBe(404);
    expect(patched.data.code).toBe('NOT_FOUND');

    const malformed = await patchMacro('not-a-uuid', { title: 'nope' });
    expect(malformed.status).toBe(404);
    expect((await deleteMacro('not-a-uuid')).status).toBe(404);
  });
});

describe('the bounds at the API (R1, R2)', () => {
  test('Zod refuses an over-long title, an over-long body and an empty patch with 400, before SQL', async () => {
    const overTitle = await createMacro({
      title: 'x'.repeat(MACRO_TITLE_MAX + 1),
      body: 'ok',
    });
    expect(overTitle.status).toBe(400);
    expect(overTitle.data.error).toBe('Invalid input');

    const overBody = await createMacro({
      title: `bounds ${RUN}`,
      body: 'y'.repeat(SUPPORT_MESSAGE_MAX + 1),
    });
    expect(overBody.status).toBe(400);

    const macro = await makeMacro({ title: `bounds ${RUN}`, body: 'ok' });
    const empty = await patchMacro(macro.id, {});
    expect(empty.status).toBe(400);
    expect(empty.data.error).toBe('Invalid input');

    // Nothing of the refused writes reached the table.
    const [count] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_macros
      WHERE title = ${'x'.repeat(MACRO_TITLE_MAX + 1)}
    `;
    expect(count!.count).toBe(0);
  });

  test('the boundary values are accepted end to end (80 and 5000)', async () => {
    const macro = await makeMacro({
      title: `${'z'.repeat(MACRO_TITLE_MAX - RUN.length - 1)} ${RUN}`,
      body: 'w'.repeat(SUPPORT_MESSAGE_MAX),
    });

    expect(macro.title).toHaveLength(MACRO_TITLE_MAX);
    expect(macro.body).toHaveLength(SUPPORT_MESSAGE_MAX);
  });
});

// LAST: the revoke is irreversible for this run's staff persona.
describe('a revoke takes the library away mid-session (S5)', () => {
  test('after fn_set_staff(false) the very next macro request is 403 NOT_STAFF', async () => {
    expect((await listMacros()).status).toBe(200);

    await sql`SELECT * FROM fn_set_staff(${staff.email}, false, 'c-a2-test', 'revoked')`;

    const after = await listMacros();
    expect(after.status).toBe(403);
    expect(after.data as ErrorBody).toEqual({
      error: 'Staff access required',
      code: 'NOT_STAFF',
    });
  });
});
