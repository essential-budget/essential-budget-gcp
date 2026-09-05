/**
 * `requireStaff` (support tickets A1, milestone S5 / R12): the staff gate on
 * `/api/admin/support/*`. The one database read is INJECTED (the
 * `requireBetaFeature` seam), never `mock.module`'d: bun applies module mocks
 * process-wide, and stubbing `db/config` from a middleware test hung the
 * whole backend suite once (D-034).
 *
 * The milestone's must-fail: a forged `is_staff: true` in the body, a header
 * or the token claims changes nothing; only the `users` row decides.
 */

import { describe, it, expect, beforeEach } from 'bun:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { sql } from '../../db/config';
import {
  createRequireStaff,
  requireStaff,
  staffLookupWith,
  NOT_STAFF,
  type StaffLookup,
} from '../staff';

const PG_USER_ID = '7d3a5b7c-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

let rows: Array<{ is_staff: boolean }> = [];
const lookupCalls: string[] = [];
const lookup: StaffLookup = (pgUserId) => {
  lookupCalls.push(pgUserId);
  return Promise.resolve(rows);
};

type Vars = {
  pgUserId: string;
  staffUserId: string;
  user: { uid: string; is_staff?: boolean };
};

function buildApp(
  pgUserId: string | null,
  middleware: ReturnType<typeof createRequireStaff> = createRequireStaff(
    lookup,
  ),
) {
  const app = new Hono<{ Variables: Vars }>();
  app.use('*', async (c, next) => {
    if (pgUserId) c.set('pgUserId', pgUserId);
    // A token claim a client could forge: never consulted.
    c.set('user', { uid: 'fb-uid', is_staff: true });
    await next();
  });
  app.use('*', middleware);
  app.all('/tickets', (c) =>
    c.json({ ok: true, staffUserId: c.get('staffUserId') ?? null }),
  );
  // The shape of the real app's onError for an HTTPException with a cause
  // (index.ts): `{ error, ...cause }` at the exception's status.
  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const cause = err.cause as Record<string, unknown> | undefined;
      return c.json({ error: err.message, ...cause }, err.status);
    }
    return c.json({ error: 'unexpected' }, 500);
  });
  return app;
}

const forgedRequest = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Is-Staff': 'true' },
  body: JSON.stringify({ is_staff: true, isStaff: true }),
};

describe('requireStaff', () => {
  beforeEach(() => {
    rows = [];
    lookupCalls.length = 0;
  });

  it('403 NOT_STAFF when the users row says false, whatever the body, headers or token claim', async () => {
    rows = [{ is_staff: false }];
    const app = buildApp(PG_USER_ID);

    const res = await app.request('/tickets', forgedRequest);

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'Staff access required',
      code: NOT_STAFF,
    });
    expect(lookupCalls).toEqual([PG_USER_ID]);
  });

  it('403 NOT_STAFF when there is no users row at all', async () => {
    rows = [];
    const app = buildApp(PG_USER_ID);

    const res = await app.request('/tickets', forgedRequest);

    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(NOT_STAFF);
  });

  it('passes when the users row says true and sets staffUserId to the PostgreSQL id', async () => {
    rows = [{ is_staff: true }];
    const app = buildApp(PG_USER_ID);

    const res = await app.request('/tickets');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, staffUserId: PG_USER_ID });
    expect(lookupCalls).toEqual([PG_USER_ID]);
  });

  it('reads the database on every request (a revoke lands on the next call)', async () => {
    rows = [{ is_staff: true }];
    const app = buildApp(PG_USER_ID);
    expect((await app.request('/tickets')).status).toBe(200);

    rows = [{ is_staff: false }];
    expect((await app.request('/tickets')).status).toBe(403);
    expect(lookupCalls).toEqual([PG_USER_ID, PG_USER_ID]);
  });

  it('401 AUTH_REQUIRED without pgUserId in context, and no database read', async () => {
    rows = [{ is_staff: true }];
    const app = buildApp(null);

    const res = await app.request('/tickets');

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'Authentication required',
      code: 'AUTH_REQUIRED',
    });
    expect(lookupCalls).toEqual([]);
  });

  it('lets OPTIONS (CORS preflight) through without a database read', async () => {
    rows = [{ is_staff: false }];
    const app = buildApp(PG_USER_ID);

    const res = await app.request('/tickets', { method: 'OPTIONS' });

    expect(res.status).toBe(200);
    expect(lookupCalls).toEqual([]);
  });

  it('the exported instance (real lookup) is the same gate: the two branches that need no database', async () => {
    // `requireStaff` is what the staff router mounts. Its database read is
    // the real `users` query, so only the branches that return before it can
    // run here; they prove the instance is this middleware, not another.
    const app = buildApp(null, requireStaff);

    const preflight = await app.request('/tickets', { method: 'OPTIONS' });
    expect(preflight.status).toBe(200);

    const unauthenticated = await app.request('/tickets');
    expect(unauthenticated.status).toBe(401);
    expect(((await unauthenticated.json()) as { code: string }).code).toBe(
      'AUTH_REQUIRED',
    );
  });
});

describe('staffLookupWith (the real statement)', () => {
  it('selects is_staff from users by the PostgreSQL id, parameterized', async () => {
    const calls: Array<{ text: string; values: unknown[] }> = [];
    const fakeSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('$'), values });
      return Promise.resolve([{ is_staff: true }]);
    }) as unknown as typeof sql;

    const result = await staffLookupWith(fakeSql)(PG_USER_ID);

    expect(result).toEqual([{ is_staff: true }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].text.replace(/\s+/g, ' ').trim()).toBe(
      'SELECT is_staff FROM users WHERE id = $::uuid',
    );
    expect(calls[0].values).toEqual([PG_USER_ID]);
  });

  it('runs a fresh query per call (no caching of the flag)', async () => {
    let n = 0;
    const fakeSql = (() => {
      n++;
      return Promise.resolve([{ is_staff: false }]);
    }) as unknown as typeof sql;
    const lookupOnce = staffLookupWith(fakeSql);

    await lookupOnce(PG_USER_ID);
    await lookupOnce(PG_USER_ID);

    expect(n).toBe(2);
  });
});
