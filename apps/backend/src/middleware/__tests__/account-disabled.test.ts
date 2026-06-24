/**
 * Account-disable enforcement tests (migration 070, finding B-H1).
 *
 * checkRevoked was removed from token verification; these tests pin the
 * replacement: users.disabled_at rejects on the very next request via the
 * auth middleware (reads and writes alike), the middleware-bypassing
 * POST /api/users/login has its own check, banned users never record
 * logins, and the admin endpoints are key-gated.
 *
 * Deliberately uses restorable spyOn (never mock.module): module mocks are
 * process-global in bun test and poison files that run later in the suite.
 */

process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/test';

import {
  describe,
  expect,
  it,
  spyOn,
  beforeEach,
  afterAll,
  type Mock,
} from 'bun:test';
import { Hono } from 'hono';
import { adminAuth } from '../../lib/firebase-admin';
import { UserRepository } from '../../repositories/user.repository';
import { createSubscriptionService } from '../../lib/services/subscription.service';
import { requireAuth, requirePremium } from '../auth';
import type { User } from '../../types/frontend-types';

const FIREBASE_UID = 'fb-uid-disabled-tests';
const PG_USER_ID = '11111111-2222-3333-4444-555555555555';

// Decoded token "returned by Firebase". auth_time fresh relative to the
// stored last_login so updateLogin WOULD fire for an active user.
const decodedToken = {
  uid: FIREBASE_UID,
  email: 'disabled-tests@example.com',
  auth_time: Math.floor(Date.now() / 1000),
  firebase: { sign_in_provider: 'google.com' },
} as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>;

// In-memory stand-in for the users row the middleware fetches each request.
const userRow: Record<string, unknown> = {};

const verifyIdTokenSpy = spyOn(adminAuth, 'verifyIdToken').mockResolvedValue(
  decodedToken,
);
const findByFirebaseUidSpy = spyOn(
  UserRepository.prototype,
  'findByFirebaseUid',
).mockImplementation(async () => ({ ...userRow }) as unknown as User);
const updateLoginSpy = spyOn(
  UserRepository.prototype,
  'updateLogin',
).mockImplementation(async () => ({ ...userRow }) as unknown as User);
const createSpy = spyOn(UserRepository.prototype, 'create').mockImplementation(
  async () => ({ ...userRow }) as unknown as User,
);
const subscriptionProto = Object.getPrototypeOf(createSubscriptionService());
const subscriptionSpy = spyOn(
  subscriptionProto,
  'getSubscriptionStatus',
).mockResolvedValue({ isPremium: true, tier: 'premium', premiumSince: null });

afterAll(() => {
  verifyIdTokenSpy.mockRestore();
  findByFirebaseUidSpy.mockRestore();
  updateLoginSpy.mockRestore();
  createSpy.mockRestore();
  (subscriptionSpy as Mock<() => unknown>).mockRestore();
});

function resetUserRow(overrides: Record<string, unknown> = {}) {
  for (const key of Object.keys(userRow)) delete userRow[key];
  Object.assign(userRow, {
    id: PG_USER_ID,
    eml: 'disabled-tests@example.com',
    signup_country: 'US',
    in: new Date(0), // ancient last_login so a fresh auth_time records a login
    disabled_at: null,
    ...overrides,
  });
  updateLoginSpy.mockClear();
  createSpy.mockClear();
}

function makeApp(middleware: typeof requireAuth) {
  const app = new Hono<{ Variables: { pgUser: { id: string } } }>();
  app.use('*', middleware);
  app.get('/protected', (c) =>
    c.json({ ok: true, pgUser: c.get('pgUser')?.id }),
  );
  return app;
}

const authedHeaders = { Authorization: 'Bearer some-token' };

describe('requireAuth account-status enforcement', () => {
  beforeEach(() => resetUserRow());

  it('rejects a disabled user with 403 ACCOUNT_DISABLED on any request', async () => {
    resetUserRow({ disabled_at: new Date() });
    const res = await makeApp(requireAuth).request('/protected', {
      headers: authedHeaders,
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe('ACCOUNT_DISABLED');
    expect(typeof body.message).toBe('string');
  });

  it('does not record a login for a disabled user', async () => {
    resetUserRow({ disabled_at: new Date() });
    await makeApp(requireAuth).request('/protected', {
      headers: authedHeaders,
    });
    expect(updateLoginSpy).not.toHaveBeenCalled();
  });

  it('lets an active user through and caches pgUser in context', async () => {
    const res = await makeApp(requireAuth).request('/protected', {
      headers: authedHeaders,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.pgUser).toBe(PG_USER_ID);
  });

  it('records a login for an active user with a fresh auth_time', async () => {
    await makeApp(requireAuth).request('/protected', {
      headers: authedHeaders,
    });
    expect(updateLoginSpy).toHaveBeenCalledTimes(1);
  });
});

describe('requirePremium account-status enforcement (shared path)', () => {
  beforeEach(() => resetUserRow());

  it('rejects a disabled user with 403 ACCOUNT_DISABLED', async () => {
    resetUserRow({ disabled_at: new Date() });
    const res = await makeApp(
      requirePremium as unknown as typeof requireAuth,
    ).request('/protected', { headers: authedHeaders });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe('ACCOUNT_DISABLED');
  });

  it('lets an active premium user through', async () => {
    const res = await makeApp(
      requirePremium as unknown as typeof requireAuth,
    ).request('/protected', { headers: authedHeaders });
    expect(res.status).toBe(200);
  });
});

describe('POST /api/users/login account-status enforcement (bypasses requireAuth)', () => {
  beforeEach(() => resetUserRow());

  it('rejects a disabled existing user with 403 and records no login', async () => {
    resetUserRow({ disabled_at: new Date() });
    const { default: usersApp } = await import('../../routes/users');
    const res = await usersApp.request('/login', {
      method: 'POST',
      headers: { ...authedHeaders, 'X-Client-Region': 'US' },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe('ACCOUNT_DISABLED');
    expect(updateLoginSpy).not.toHaveBeenCalled();
  });

  it('still returns the user for an active existing US user (regression guard)', async () => {
    const { default: usersApp } = await import('../../routes/users');
    const res = await usersApp.request('/login', {
      method: 'POST',
      headers: { ...authedHeaders, 'X-Client-Region': 'US' },
    });
    expect(res.status).toBe(200);
    expect(updateLoginSpy).toHaveBeenCalledTimes(1);
  });
});

describe('admin disable/enable endpoints', () => {
  it('rejects without the sys-check key (401), never touching the DB', async () => {
    delete process.env.SYS_CHECK_API_KEY;
    const { adminUsersApp } = await import('../../routes/admin-users.routes');
    for (const path of ['/disable', '/enable']) {
      const res = await adminUsersApp.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.com', reason: 'spam' }),
      });
      expect(res.status).toBe(401);
    }
  });
});
