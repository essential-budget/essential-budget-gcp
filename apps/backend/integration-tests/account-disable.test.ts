/**
 * Account-disable enforcement integration tests (migration 070, finding B-H1).
 *
 * Token verification no longer calls Firebase with checkRevoked; the ban
 * mechanism is users.disabled_at, enforced in the auth middleware on every
 * request. These tests exercise the real DB paths the unit tests cannot:
 * the live middleware rejection, the login-route bypass guard, ban survival
 * through fn_create_user's email-dedup rebind, and the inactive-accounts
 * cron exemption for disabled users.
 */

import { describe, it, expect, beforeAll } from 'bun:test';
import { createTestUser } from './utils/test-auth';
import { apiRequest, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Account disable enforcement (users.disabled_at)', () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser({ displayName: 'Disable Target' });
    // Materialize the PG user row (first authenticated request creates it).
    const res = await apiRequest({
      method: 'GET',
      path: '/api/budgets',
      user,
    });
    expect(res.status).toBe(200);
  });

  it('disabled user is rejected with 403 ACCOUNT_DISABLED on reads and writes', async () => {
    await db.setUserDisabledByFirebaseUid(user.uid, true);
    try {
      const read = await apiRequest<{ code?: string }>({
        method: 'GET',
        path: '/api/budgets',
        user,
      });
      expect(read.status).toBe(403);
      expect(read.data.code).toBe('ACCOUNT_DISABLED');

      const write = await apiRequest<{ code?: string }>({
        method: 'POST',
        path: '/api/budgets',
        body: { nm: 'Should Not Exist', cur: 'USD' },
        user,
      });
      expect(write.status).toBe(403);
      expect(write.data.code).toBe('ACCOUNT_DISABLED');
    } finally {
      await db.setUserDisabledByFirebaseUid(user.uid, false);
    }
  });

  it('POST /api/users/login (middleware bypass) also rejects a disabled user', async () => {
    await db.setUserDisabledByFirebaseUid(user.uid, true);
    try {
      const res = await apiRequest<{ code?: string }>({
        method: 'POST',
        path: '/api/users/login',
        user,
      });
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('ACCOUNT_DISABLED');
    } finally {
      await db.setUserDisabledByFirebaseUid(user.uid, false);
    }
  });

  it('re-enabling restores access on the next request', async () => {
    await db.setUserDisabledByFirebaseUid(user.uid, true);
    await db.setUserDisabledByFirebaseUid(user.uid, false);
    const res = await apiRequest({
      method: 'GET',
      path: '/api/budgets',
      user,
    });
    expect(res.status).toBe(200);
  });

  it('ban survives fn_create_user email-dedup (new Firebase account, same email)', async () => {
    await db.setUserDisabledByFirebaseUid(user.uid, true);
    try {
      // Simulates the banned user creating a brand-new Firebase account with
      // the SAME email: fn_create_user rebinds firebase_uid onto the existing
      // row and must preserve disabled_at.
      const newUid = `rebind-${Date.now()}`;
      await db.runFnCreateUser(newUid, user.email);

      const row = await db.getUserRowByEmail(user.email);
      expect(row).not.toBeNull();
      expect(row!.firebase_uid).toBe(newUid);
      expect(row!.disabled_at).not.toBeNull();
    } finally {
      // Restore the original uid binding and clear the flag for later tests.
      await db.runFnCreateUser(user.uid, user.email);
      await db.setUserDisabledByFirebaseUid(user.uid, false);
    }
  });

  it('admin disable/enable endpoints reject without the sys-check key (401)', async () => {
    // Real-server wiring pin for the requireSysCheckKey gate on
    // /api/admin/users/*. This used to live in the unit suite by importing
    // admin-users.routes, but any route-module import from the unit suite
    // deadlocks bun's module registry alongside the route tests' process-wide
    // mock.module calls (D-034), so the wiring is proven here and the gate
    // middleware itself is unit-tested in
    // src/middleware/__tests__/account-disabled.test.ts.
    for (const path of [
      '/api/admin/users/disable',
      '/api/admin/users/enable',
    ]) {
      const res = await apiRequest({
        method: 'POST',
        path,
        body: {
          email: 'gate-probe@example.com',
          reason: 'integration gate probe',
        },
      });
      expect(res.status).toBe(401);
    }
  });

  // A test for `DELETE /cron/inactive-accounts` stood here: a banned user must
  // survive the inactive-accounts sweep, because deleting the row erases the
  // ban while the Firebase account lives on. It had stopped testing anything.
  // The route was removed when every scheduled job moved off HTTP, the column
  // it staged (`deletion_warning_sent_at`) was dropped by migration 115, and
  // it early-returned whenever CRON_AUTH_TOKEN was unset, which is always
  // locally. The guarantee itself is real and still enforced, by
  // `disabled_at IS NULL` in inactive-account-removal.job.ts, so it moved to
  // that job's unit suite where it can actually run (D-032).
});
