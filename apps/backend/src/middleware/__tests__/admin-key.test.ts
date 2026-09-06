/**
 * `requireAdminKey` (support tickets A1, milestone S4 / R12): the
 * server-to-server gate on `/api/admin/support/*`. No database, no Firebase:
 * the middleware reads one header and one environment variable.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Hono } from 'hono';
import {
  requireAdminKey,
  ADMIN_KEY_HEADER,
  ADMIN_KEY_REQUIRED,
} from '../admin-key';

const KEY = 'unit-test-admin-key';
const savedEnv = process.env.ADMIN_API_KEY;

function buildApp() {
  let reached = 0;
  const app = new Hono();
  app.use('*', requireAdminKey);
  app.get('/tickets', (c) => {
    reached++;
    return c.json({ ok: true });
  });
  return { app, reachedHandler: () => reached };
}

async function expectKeyRequired(res: Response) {
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({
    error: 'Unauthorized',
    code: ADMIN_KEY_REQUIRED,
  });
}

describe('requireAdminKey', () => {
  beforeEach(() => {
    process.env.ADMIN_API_KEY = KEY;
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = savedEnv;
  });

  it('401 ADMIN_KEY_REQUIRED when the environment variable is unset (fails closed)', async () => {
    delete process.env.ADMIN_API_KEY;
    const { app, reachedHandler } = buildApp();

    const res = await app.request('/tickets', {
      headers: { [ADMIN_KEY_HEADER]: KEY },
    });

    await expectKeyRequired(res);
    expect(reachedHandler()).toBe(0);
  });

  it('401 ADMIN_KEY_REQUIRED when the environment variable is empty', async () => {
    process.env.ADMIN_API_KEY = '';
    const { app, reachedHandler } = buildApp();

    const res = await app.request('/tickets', {
      headers: { [ADMIN_KEY_HEADER]: '' },
    });

    await expectKeyRequired(res);
    expect(reachedHandler()).toBe(0);
  });

  it('401 ADMIN_KEY_REQUIRED when the header is missing', async () => {
    const { app, reachedHandler } = buildApp();

    const res = await app.request('/tickets');

    await expectKeyRequired(res);
    expect(reachedHandler()).toBe(0);
  });

  it('401 ADMIN_KEY_REQUIRED when the header differs (wrong value, prefix, suffix)', async () => {
    const { app, reachedHandler } = buildApp();

    for (const wrong of ['not-the-key', KEY.slice(0, -1), `${KEY}x`]) {
      const res = await app.request('/tickets', {
        headers: { [ADMIN_KEY_HEADER]: wrong },
      });
      await expectKeyRequired(res);
    }
    expect(reachedHandler()).toBe(0);
  });

  it('does not accept the key through another header (a bearer token, a query string)', async () => {
    const { app, reachedHandler } = buildApp();

    const res = await app.request(`/tickets?key=${KEY}`, {
      headers: { Authorization: `Bearer ${KEY}` },
    });

    await expectKeyRequired(res);
    expect(reachedHandler()).toBe(0);
  });

  it('passes on a matching header, whatever the header-name case', async () => {
    const { app, reachedHandler } = buildApp();

    const canonical = await app.request('/tickets', {
      headers: { [ADMIN_KEY_HEADER]: KEY },
    });
    expect(canonical.status).toBe(200);
    expect(await canonical.json()).toEqual({ ok: true });

    const lower = await app.request('/tickets', {
      headers: { 'x-admin-key': KEY },
    });
    expect(lower.status).toBe(200);
    expect(reachedHandler()).toBe(2);
  });

  it('lets OPTIONS (CORS preflight) through without a key', async () => {
    delete process.env.ADMIN_API_KEY;
    const { app } = buildApp();

    const res = await app.request('/tickets', { method: 'OPTIONS' });

    // The contract: the key check did not answer 401. Hono answers 404 for an
    // OPTIONS request with no OPTIONS handler, which is fine here.
    expect(res.status).not.toBe(401);
  });
});
