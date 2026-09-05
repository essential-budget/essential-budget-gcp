/**
 * The two support routers as scaffolds (support tickets A1, slice B.1): the
 * middleware chain each carries, in order, read from the Hono registry the
 * apps expose, and the key check's behaviour in process (no server, no
 * database, no Firebase): it answers before any token work.
 *
 * Bindings are captured at module load, in the same synchronous import graph
 * the routers evaluate in, so the identity assertions hold even after a later
 * routes-phase file has `mock.module`'d `middleware/auth` process-wide
 * (bun preloads files concurrently, D-034/D-035). For the same reason this
 * file asserts nothing that depends on `requireAuth`'s own behaviour: the
 * live chain (key alone → `AUTH_REQUIRED`, key + non-staff token →
 * `NOT_STAFF`) is proven against the running server by the integration
 * suite (C.2) and the R16 e2e (D.1). This file mocks nothing.
 *
 * C.2 extends this file with the handlers.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import { requireAuth } from '../../middleware/auth';
import {
  requireAdminKey,
  ADMIN_KEY_REQUIRED,
} from '../../middleware/admin-key';
import { requireStaff } from '../../middleware/staff';
import { adminSupportApp, staffRouteList } from '../admin-support.routes';
import supportApp from '../support.routes';

type RouterLike = {
  routes: Array<{ method: string; path: string; handler: unknown }>;
};

/** The wildcard chain entries of a router, captured now (see the header). */
function chainOf(app: RouterLike): unknown[] {
  return app.routes
    .filter((route) => route.method === 'ALL' && route.path === '/*')
    .map((route) => route.handler);
}
const staffChain = chainOf(adminSupportApp);
const staffFirst = adminSupportApp.routes[0]?.handler;
const userChain = chainOf(supportApp);
const userFirst = supportApp.routes[0]?.handler;
const expectedStaffChain = [requireAdminKey, requireAuth, requireStaff];
const expectedUserChain = [requireAuth];

const KEY = 'unit-test-admin-key';
const savedEnv = process.env.ADMIN_API_KEY;

describe('adminSupportApp (staff router scaffold)', () => {
  beforeEach(() => {
    process.env.ADMIN_API_KEY = KEY;
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = savedEnv;
  });

  it('registers requireAdminKey, requireAuth, requireStaff on every route, in that order', () => {
    expect(staffChain).toEqual(expectedStaffChain);
    // The chain is the first thing registered: nothing runs before the key.
    expect(staffFirst).toBe(requireAdminKey);
  });

  it('staffRouteList() lists the concrete routes only (none yet; the chain entries are excluded)', () => {
    const concrete = adminSupportApp.routes.filter(
      (route) => route.method !== 'ALL',
    );

    expect(staffRouteList()).toEqual(
      concrete.map((route) => ({ method: route.method, path: route.path })),
    );
    expect(staffRouteList().some((route) => route.method === 'ALL')).toBe(
      false,
    );
  });

  it('a request with neither key nor token is 401 ADMIN_KEY_REQUIRED (the key answers first)', async () => {
    const res = await adminSupportApp.request('/tickets');

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'Unauthorized',
      code: ADMIN_KEY_REQUIRED,
    });
  });

  it('a token without the key is still 401 ADMIN_KEY_REQUIRED (no token verification is attempted)', async () => {
    const res = await adminSupportApp.request('/tickets', {
      headers: { Authorization: 'Bearer some-token' },
    });

    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe(
      ADMIN_KEY_REQUIRED,
    );
  });

  it('the key check applies to any path and method under the router, not only registered ones', async () => {
    const res = await adminSupportApp.request('/not/a/route', {
      method: 'POST',
    });

    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe(
      ADMIN_KEY_REQUIRED,
    );
  });
});

describe('supportApp (user router scaffold)', () => {
  it('registers requireAuth on every route and nothing before it', () => {
    expect(userChain).toEqual(expectedUserChain);
    expect(userFirst).toBe(requireAuth);
  });
});
