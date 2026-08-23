/**
 * In-process HTTP tests for /api/errors (no running server, no DB): the Hono
 * handlers run with auth stubbed and the repository stubbed via bun:test
 * mock.module. Covers the route wiring the DB-direct integration test
 * (`integration-tests/frontend-errors.test.ts`) and the HTTP integration test
 * (`integration-tests/errors-route.test.ts`) do not isolate: the validated
 * body reaches `create` scoped to the PostgreSQL user id (never the Firebase
 * uid), the automatic payload carries neither new field (milestone decision
 * D2), the over-long note is a 400, the repository failure is the catch-all
 * 500, and the GET passes `limit` through unclamped (the database function
 * is the one clamp) for any 32-bit integer, refusing a non-numeric,
 * fractional or out-of-int32-range limit (which PostgreSQL's `integer`
 * parameter would reject, and the route would answer as a 500) with a 400.
 *
 * In-app error log, slice B.1 (docs/core-platform/features/error-log/README.md).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import type {
  FrontendError,
  FrontendErrorRecord,
} from '@my-eb-app/shared/schemas';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3457';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '44444444-4444-4444-8444-444444444444';
const FIREBASE_UID = 'fb-uid-errors-route';

// Controllable holders so each test drives a branch.
const repo = {
  create: mock(async (_pgUserId: string, _input: FrontendError) => undefined),
  listForUser: mock(
    async (
      _pgUserId: string,
      _limit: number,
    ): Promise<FrontendErrorRecord[]> => [],
  ),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: FIREBASE_UID });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
  requireAuth: async (c: Context, next: Next) => {
    c.set('user', { uid: FIREBASE_UID });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    c.set('user', { uid: FIREBASE_UID });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
}));

// Capture-then-delegate, spreading the FULL real barrel (the
// shopping-lists-route.test.ts shape): mocking the barrel with a bare object
// write-through-corrupts the SOURCE modules' factory bindings for every later
// direct importer in the aggregate run. The real bindings are captured as
// VALUES first; the one stubbed factory delegates back to the real one once
// this file's tests finish.
const realReposBarrel = await import('../../repositories');
const realReposBarrelValues = { ...realReposBarrel };
let errorsRouteMockActive = true;
afterAll(() => {
  errorsRouteMockActive = false;
});
mock.module('../../repositories', () => ({
  ...realReposBarrelValues,
  createFrontendErrorRepository: (
    ...args: Parameters<
      typeof realReposBarrelValues.createFrontendErrorRepository
    >
  ) =>
    errorsRouteMockActive
      ? (repo as unknown as ReturnType<
          typeof realReposBarrelValues.createFrontendErrorRepository
        >)
      : realReposBarrelValues.createFrontendErrorRepository(...args),
}));

const { default: errorsApp } = await import('../errors');

/** The seven fields the automatic senders post today, and nothing else. */
const automaticPayload = (): FrontendError => ({
  error_name: 'TypeError',
  error_message: "Cannot read properties of undefined (reading 'id')",
  error_stack:
    "TypeError: Cannot read properties of undefined (reading 'id')\n    at BudgetPage",
  component_stack: null,
  url: 'https://app.example.com/budgets/abc',
  user_agent: 'Mozilla/5.0 (test)',
  app_version: '1.9.1182',
});

const post = (body: unknown) =>
  errorsApp.request('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const record = (
  overrides: Partial<FrontendErrorRecord> = {},
): FrontendErrorRecord => ({
  id: '55555555-5555-4555-8555-555555555555',
  error_name: 'TypeError',
  error_message: 'boom',
  error_stack: null,
  component_stack: null,
  url: 'https://app.example.com/',
  user_agent: null,
  app_version: null,
  user_note: null,
  user_reported: false,
  created_at: '2026-08-23T12:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  repo.create.mockClear();
  repo.create.mockImplementation(async () => undefined);
  repo.listForUser.mockClear();
  repo.listForUser.mockImplementation(async () => []);
});

describe('POST /api/errors', () => {
  it('D2: the automatic payload reaches create with neither new field, scoped to the pg user, and answers 201', async () => {
    const res = await post(automaticPayload());

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true });

    expect(repo.create).toHaveBeenCalledTimes(1);
    const [pgUserId, input] = repo.create.mock.calls[0]!;
    expect(pgUserId).toBe(PG_USER_ID);
    expect(pgUserId).not.toBe(FIREBASE_UID);
    expect(input).toEqual(automaticPayload());
    expect('user_reported' in input).toBe(false);
    expect('user_note' in input).toBe(false);
  });

  it('R6: a report passes user_note (trimmed) and user_reported: true to create, scoped to the pg user', async () => {
    const res = await post({
      ...automaticPayload(),
      user_note: '  I was renaming a category  ',
      user_reported: true,
    });

    expect(res.status).toBe(201);
    expect(repo.create).toHaveBeenCalledTimes(1);
    const [pgUserId, input] = repo.create.mock.calls[0]!;
    expect(pgUserId).toBe(PG_USER_ID);
    expect(input.user_note).toBe('I was renaming a category');
    expect(input.user_reported).toBe(true);
  });

  it('refuses a note longer than 2000 characters with the standard 400 and stores nothing', async () => {
    const res = await post({
      ...automaticPayload(),
      user_note: 'x'.repeat(2001),
      user_reported: true,
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; details: unknown[] };
    expect(body.error).toBe('Invalid input');
    expect(body.details.length).toBeGreaterThan(0);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('refuses a body missing the required fields with a 400 and stores nothing', async () => {
    const res = await post({ error_name: 'TypeError' });

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid input',
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('answers the catch-all 500 when the repository fails, without leaking the cause', async () => {
    repo.create.mockImplementation(async () => {
      throw new Error('connection refused: internal detail');
    });

    const res = await post(automaticPayload());

    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toContain('Failed to log error. Please try again later.');
    expect(text).not.toContain('internal detail');
  });
});

describe('GET /api/errors', () => {
  it("lists the pg user's rows with the default limit of 50 and answers { errors }", async () => {
    const rows = [
      record({
        id: '66666666-6666-4666-8666-666666666666',
        user_reported: true,
        user_note: 'a note',
      }),
      record(),
    ];
    repo.listForUser.mockImplementation(async () => rows);

    const res = await errorsApp.request('/');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ errors: rows });
    expect(repo.listForUser).toHaveBeenCalledTimes(1);
    expect(repo.listForUser).toHaveBeenCalledWith(PG_USER_ID, 50);
  });

  it('passes a numeric limit through unchanged (the database function is the one clamp)', async () => {
    await errorsApp.request('/?limit=7');
    expect(repo.listForUser).toHaveBeenLastCalledWith(PG_USER_ID, 7);

    await errorsApp.request('/?limit=500');
    expect(repo.listForUser).toHaveBeenLastCalledWith(PG_USER_ID, 500);
  });

  it('passes the int32 edges through unchanged: the bound is the integer type, not a clamp', async () => {
    const edges: Array<[string, number]> = [
      ['2147483647', 2147483647],
      ['-2147483648', -2147483648],
      ['0', 0],
      ['-5', -5],
    ];
    for (const [raw, expected] of edges) {
      const res = await errorsApp.request(`/?limit=${raw}`);
      expect(res.status).toBe(200);
      expect(repo.listForUser).toHaveBeenLastCalledWith(PG_USER_ID, expected);
    }
    expect(repo.listForUser).toHaveBeenCalledTimes(edges.length);
  });

  it("refuses a limit outside the int32 range (what the function's integer parameter can hold) with the standard 400 and reads nothing", async () => {
    // Each of these passes `z.coerce.number().int()` (they are integers) and
    // used to reach the repository, where PostgreSQL answered "out of range
    // for type integer" and the route a 500.
    for (const raw of [
      '2147483648',
      '-2147483649',
      '1e10',
      '9007199254740993',
      '1e21',
    ]) {
      const res = await errorsApp.request(`/?limit=${raw}`);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; details: unknown[] };
      expect(body.error).toBe('Invalid input');
      expect(body.details.length).toBeGreaterThan(0);
    }
    expect(repo.listForUser).not.toHaveBeenCalled();
  });

  it('refuses a non-numeric limit with the standard 400 and reads nothing', async () => {
    const res = await errorsApp.request('/?limit=abc');

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid input',
    );
    expect(repo.listForUser).not.toHaveBeenCalled();
  });

  it('refuses a fractional limit with a 400', async () => {
    const res = await errorsApp.request('/?limit=2.5');

    expect(res.status).toBe(400);
    expect(repo.listForUser).not.toHaveBeenCalled();
  });

  it('answers an empty list as { errors: [] }', async () => {
    const res = await errorsApp.request('/');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ errors: [] });
  });
});
