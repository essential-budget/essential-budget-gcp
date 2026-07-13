process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';

import { describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';
import type { User } from '../../types/frontend-types';

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: () => Promise.resolve(),
}));

const { requireUGCConsent } = await import('../auth');

function buildConsentApp(pgUser?: User) {
  const app = new Hono<{ Variables: { pgUser: User } }>();
  app.use('*', async (c, next) => {
    if (pgUser) c.set('pgUser', pgUser);
    await next();
  });
  app.use('*', requireUGCConsent);
  app.get('/community', (c) => c.json({ ok: true }));
  return app;
}

describe('requireUGCConsent', () => {
  it('allows an authenticated user with recorded consent', async () => {
    const response = await buildConsentApp({
      id: 'pg-user',
      ugc: true,
    }).request('/community');

    expect(response.status).toBe(200);
  });

  it('rejects an authenticated user without consent', async () => {
    const response = await buildConsentApp({
      id: 'pg-user',
      ugc: false,
    }).request('/community');

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'Community-content consent required',
      code: 'UGC_CONSENT_REQUIRED',
    });
  });

  it('rejects a request without an authenticated PostgreSQL user', async () => {
    const response = await buildConsentApp().request('/community');

    expect(response.status).toBe(401);
  });
});
