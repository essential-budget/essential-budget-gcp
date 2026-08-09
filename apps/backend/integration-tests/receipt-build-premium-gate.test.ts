#!/usr/bin/env bun
/**
 * Premium gate on building/syncing a budget from receipts (v2 pricing D5,
 * slice P3; re-pointed at the v2 sync routes in S8 when the deterministic
 * budget-proposal routes were deleted), end to end against the real API:
 * real Firebase emulator auth, the REAL requirePremium middleware, and the
 * real subscription lookup.
 *
 * Covers the gate contract on all three sync routes:
 * 1. A FREE budget owner is refused the status GET, the trigger POST, and
 *    the apply POST with 403 and the canonical SUBSCRIPTION_REQUIRED upgrade
 *    shape (the mobile client routes that code to the paywall). The apply
 *    refusal answers before the Zod gate and writes nothing.
 * 2. A PREMIUM owner passes the gate: the status GET answers (ready/empty
 *    with `built: false` on a fresh receipts-first container), and the apply
 *    reaches the Zod gate (400 on an invalid body) and the real service (409
 *    for an expired review) - never the upgrade shape. The full build/apply
 *    behavior itself is proven in receipt-sync-job.test.ts and
 *    receipt-budget-sync-apply.test.ts.
 * 3. Gate ORDER: requireBudgetAccess runs first, so a premium NON-member is
 *    still refused by budget access - premium status never bypasses RLS,
 *    and a non-member is never told about subscription state.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { setUsernameForTestUser, apiRequest, db } from './utils/test-helpers';

interface UpgradeErrorShape {
  error?: string;
  code?: string;
  isPremium?: boolean;
}

describe('Receipt budget build/sync premium gate (v2 pricing D5)', () => {
  let freeOwner: TestUser;
  let premiumOwner: TestUser;
  /** Premium, but NOT a member of anyone's budget: the RLS-order probe. */
  let premiumStranger: TestUser;
  let freeBudgetId: string;
  let premiumBudgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    freeOwner = await createTestUser({
      email: 'receipt-gate-free@test.com',
      displayName: 'Receipt Gate Free',
    });
    premiumOwner = await createTestUser({
      email: 'receipt-gate-premium@test.com',
      displayName: 'Receipt Gate Premium',
    });
    premiumStranger = await createTestUser({
      email: 'receipt-gate-stranger@test.com',
      displayName: 'Receipt Gate Stranger',
    });
    await setUsernameForTestUser(freeOwner);
    await setUsernameForTestUser(premiumOwner);
    await setUsernameForTestUser(premiumStranger);
    await db.grantPremiumByFirebaseUid(premiumOwner.uid);
    await db.grantPremiumByFirebaseUid(premiumStranger.uid);
    await db.clearBudgetCreationLog(freeOwner.uid);
    await db.clearBudgetCreationLog(premiumOwner.uid);

    const freeBudget = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: freeOwner,
      body: { nm: 'Free Receipts Budget', cur: 'USD', receiptsFirst: true },
      testName: 'gate-free-budget',
    });
    expect(freeBudget.status).toBe(201);
    freeBudgetId = freeBudget.data.id;

    const premiumBudget = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: premiumOwner,
      body: { nm: 'Premium Receipts Budget', cur: 'USD', receiptsFirst: true },
      testName: 'gate-premium-budget',
    });
    expect(premiumBudget.status).toBe(201);
    premiumBudgetId = premiumBudget.data.id;
  });

  afterAll(async () => {
    await db.close();
    await cleanupTestUsers([freeOwner, premiumOwner, premiumStranger]);
  });

  describe('a free owner is refused with the upgrade shape (403)', () => {
    it('GET sync status returns 403 SUBSCRIPTION_REQUIRED', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'GET',
        path: `/api/budgets/${freeBudgetId}/receipts/sync`,
        user: freeOwner,
        testName: 'gate-free-status',
      });
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('SUBSCRIPTION_REQUIRED');
      expect(res.data.isPremium).toBe(false);
    });

    it('POST sync trigger returns 403 SUBSCRIPTION_REQUIRED (no job, no spend)', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/receipts/sync`,
        user: freeOwner,
        testName: 'gate-free-trigger',
      });
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('SUBSCRIPTION_REQUIRED');
    });

    it('POST sync apply returns 403 before validation and writes nothing', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/receipts/sync/apply`,
        user: freeOwner,
        // Deliberately invalid (no selections): the premium gate must
        // answer before the Zod gate, so a stale free client always sees
        // the upgrade shape, never a 400.
        body: { residueHash: 'h1' },
        testName: 'gate-free-apply',
      });
      expect(res.status).toBe(403);
      expect(res.data.code).toBe('SUBSCRIPTION_REQUIRED');

      // Nothing was written: the free budget still has no categories.
      const categories = await apiRequest<{ categories: unknown[] }>({
        method: 'GET',
        path: `/api/budgets/${freeBudgetId}/categories`,
        user: freeOwner,
        testName: 'gate-free-apply-untouched',
      });
      expect(categories.status).toBe(200);
      expect(categories.data.categories).toEqual([]);
    });
  });

  describe('a premium owner passes the gate', () => {
    it('GET sync status returns 200 (ready/empty, built false on a fresh container)', async () => {
      const res = await apiRequest<{
        state: string;
        built: boolean | null;
        proposal: { flows: unknown[]; model: string | null } | null;
        evidence: { receipts: number } | null;
      }>({
        method: 'GET',
        path: `/api/budgets/${premiumBudgetId}/receipts/sync`,
        user: premiumOwner,
        testName: 'gate-premium-status',
      });
      expect(res.status).toBe(200);
      // A fresh container: zero receipts -> the empty caught-up proposal.
      expect(res.data.state).toBe('ready');
      expect(res.data.proposal?.flows).toEqual([]);
      expect(res.data.proposal?.model).toBeNull();
      expect(res.data.evidence?.receipts).toBe(0);
      // Structure presence rides on the status (the already-collecting
      // notice reads it): a fresh container has none.
      expect(res.data.built).toBe(false);
    });

    it('POST sync apply reaches the Zod gate (400 on an invalid body, never the upgrade shape)', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${premiumBudgetId}/receipts/sync/apply`,
        user: premiumOwner,
        body: { residueHash: 'h1' }, // no selections: fails validation
        testName: 'gate-premium-apply-zod',
      });
      expect(res.status).toBe(400);
      expect(res.data.code).not.toBe('SUBSCRIPTION_REQUIRED');
    });

    it('POST sync apply reaches the real service (409 for an expired review)', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${premiumBudgetId}/receipts/sync/apply`,
        user: premiumOwner,
        body: {
          residueHash: 'no-such-cached-build',
          rules: [{ kind: 'merchant', key: 'FRESHMART' }],
        },
        testName: 'gate-premium-apply-service',
      });
      expect(res.status).toBe(409);
      expect(res.data.code).not.toBe('SUBSCRIPTION_REQUIRED');
    });
  });

  describe('gate order: budget access still runs first', () => {
    it('a premium non-member never reaches the status (RLS answer, not subscription state)', async () => {
      const res = await apiRequest<UpgradeErrorShape>({
        method: 'GET',
        path: `/api/budgets/${freeBudgetId}/receipts/sync`,
        user: premiumStranger,
        testName: 'gate-stranger-status',
      });
      expect([403, 404]).toContain(res.status);
      expect(res.data.code).not.toBe('SUBSCRIPTION_REQUIRED');
    });

    it('a premium non-member cannot trigger or apply into another budget', async () => {
      const trigger = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/receipts/sync`,
        user: premiumStranger,
        testName: 'gate-stranger-trigger',
      });
      expect([403, 404]).toContain(trigger.status);
      expect(trigger.data.code).not.toBe('SUBSCRIPTION_REQUIRED');

      const apply = await apiRequest<UpgradeErrorShape>({
        method: 'POST',
        path: `/api/budgets/${freeBudgetId}/receipts/sync/apply`,
        user: premiumStranger,
        body: {
          residueHash: 'h1',
          rules: [{ kind: 'merchant', key: 'FRESHMART' }],
        },
        testName: 'gate-stranger-apply',
      });
      expect([403, 404]).toContain(apply.status);
      expect(apply.data.code).not.toBe('SUBSCRIPTION_REQUIRED');

      // And wrote nothing into the free owner's budget.
      const categories = await apiRequest<{ categories: unknown[] }>({
        method: 'GET',
        path: `/api/budgets/${freeBudgetId}/categories`,
        user: freeOwner,
        testName: 'gate-stranger-apply-untouched',
      });
      expect(categories.data.categories).toEqual([]);
    });
  });
});
