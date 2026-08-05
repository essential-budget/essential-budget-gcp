// db/config reads DATABASE_URL at module load. Set a placeholder before any
// import that transitively pulls it in. postgres.js builds its client lazily,
// so a dummy value is enough: the lookup below is injected, so no query runs.
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';

import { describe, it, expect, beforeEach } from 'bun:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

let mockBetaFeatures: string[] | null = null;
let sqlCalls = 0;

// The lookup is INJECTED, not `mock.module`'d. Bun applies mock.module
// process-wide, so stubbing the shared `db/config` from here replaced the real
// client for every later test file in the run and hung the whole backend suite
// (D-034).
import { requireBetaFeature } from '../auth';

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
  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    return c.json({ error: 'unexpected' }, 500);
  });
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

  it('returns 403 when user lacks the feature', async () => {
    mockBetaFeatures = ['new-charts'];
    const app = buildApp('user-1');

    const res = await app.request('/protected');

    expect(res.status).toBe(403);
  });

  it('returns 403 when user has no beta_features at all', async () => {
    mockBetaFeatures = null;
    const app = buildApp('user-1');

    const res = await app.request('/protected');

    expect(res.status).toBe(403);
  });

  it('returns 401 when pgUserId is missing from context', async () => {
    mockBetaFeatures = ['plaid'];
    const app = buildApp(null);

    const res = await app.request('/protected');

    expect(res.status).toBe(401);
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
