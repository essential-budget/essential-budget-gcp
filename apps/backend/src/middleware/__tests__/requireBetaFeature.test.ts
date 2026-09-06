// db/config reads DATABASE_URL at module load. Set a placeholder before any
// import that transitively pulls it in. postgres.js builds its client lazily,
// so a dummy value is enough: the lookup below is injected, so no query runs.
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';

import { describe, it, expect, beforeEach } from 'bun:test';
import { Hono } from 'hono';

let mockBetaFeatures: string[] | null = null;
let sqlCalls = 0;

// The lookup is INJECTED, not `mock.module`'d. Bun applies mock.module
// process-wide, so stubbing the shared `db/config` from here replaced the real
// client for every later test file in the run and hung the whole backend suite
// (D-034).
import {
  FEATURE_NOT_AVAILABLE_CODE,
  FEATURE_NOT_AVAILABLE_MESSAGE,
  requireBetaFeature,
} from '../auth';
import { createErrorHandler } from '../error-handler';

/**
 * The gate's 403 as every JSON client sees it: `{ error, code, message }`,
 * rendered by the root `onError` from the exception's `cause`. Hono's
 * `compose` catches a middleware's throw at that middleware's own level and
 * hands it to `onError`, so no upstream middleware (not `requireAuth`'s
 * catch) ever renders it: the cause IS the contract.
 */
const FEATURE_NOT_AVAILABLE = {
  error: FEATURE_NOT_AVAILABLE_MESSAGE,
  code: FEATURE_NOT_AVAILABLE_CODE,
  message: FEATURE_NOT_AVAILABLE_MESSAGE,
};

const lookup = (pgUserId: string) => {
  void pgUserId;
  sqlCalls++;
  return Promise.resolve(
    mockBetaFeatures === null ? [] : [{ beta_features: mockBetaFeatures }],
  );
};

function buildApp(pgUserId: string | null) {
  const app = new Hono<{ Variables: { pgUserId: string } }>();
  app.use('*', async (c, next) => {
    if (pgUserId) c.set('pgUserId', pgUserId);
    await next();
  });
  app.use('*', requireBetaFeature('plaid', lookup));
  app.get('/protected', (c) => c.json({ ok: true }));
  // The real app's onError (index.ts installs the same factory): an
  // HTTPException WITH a cause is `{ error, ...cause }` as JSON; one WITHOUT
  // a cause falls through to `err.getResponse()`, a text/plain body. The gate
  // must carry the cause, or a JSON API answers its refusal in plain text
  // (A2 checker, round 1).
  app.onError(createErrorHandler([]));
  return app;
}

describe('requireBetaFeature', () => {
  beforeEach(() => {
    mockBetaFeatures = null;
    sqlCalls = 0;
  });

  it('passes through when user has the feature', async () => {
    mockBetaFeatures = ['plaid', 'new-charts'];
    const app = buildApp('user-1');

    const res = await app.request('/protected');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sqlCalls).toBe(1);
  });

  it('returns 403 { error, code: AUTH_ERROR, message } as JSON when user lacks the feature', async () => {
    mockBetaFeatures = ['new-charts'];
    const app = buildApp('user-1');

    const res = await app.request('/protected');

    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual(FEATURE_NOT_AVAILABLE);
  });

  it('returns the same 403 envelope when user has no beta_features at all', async () => {
    mockBetaFeatures = null;
    const app = buildApp('user-1');

    const res = await app.request('/protected');

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(FEATURE_NOT_AVAILABLE);
  });

  it('returns 401 { error, code: AUTH_REQUIRED } as JSON when pgUserId is missing from context', async () => {
    mockBetaFeatures = ['plaid'];
    const app = buildApp(null);

    const res = await app.request('/protected');

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'Authentication required',
      code: 'AUTH_REQUIRED',
    });
    expect(sqlCalls).toBe(0);
  });

  it('bypasses the check on OPTIONS (CORS preflight)', async () => {
    mockBetaFeatures = null;
    const app = buildApp('user-1');

    const res = await app.request('/protected', { method: 'OPTIONS' });

    // The contract: middleware did NOT throw 403 and did NOT query the DB.
    // (Hono returns 404 for OPTIONS with no OPTIONS handler — that's fine.)
    expect(res.status).not.toBe(403);
    expect(sqlCalls).toBe(0);
  });
});
