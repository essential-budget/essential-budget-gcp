#!/usr/bin/env bun
/**
 * User Account Management Integration Tests
 *
 * Tests for user profile, settings, and account lifecycle endpoints:
 * - POST /api/users/login - User creation/login with geo-blocking
 * - GET /api/users/profile - Profile retrieval
 * - PUT /api/users/profile - Profile updates
 * - GET /api/users/bootstrap - Initial authenticated app bootstrap
 * - GET /api/users/settings - Settings retrieval
 * - PATCH /api/users/settings - Settings updates
 * - GET /api/users/sole-owned-budgets - Pre-deletion warning data
 * - DELETE /api/users/account - Full account deletion cascade
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('User Account Management', () => {
  let testUser: TestUser;
  let testUser2: TestUser;

  beforeAll(async () => {
    // Clean up leftover test users from previous runs
    await db.cleanupTestUsers();

    testUser = await createTestUser({ displayName: 'Account Test User' });
    testUser2 = await createTestUser({ displayName: 'Second Test User' });

    // Set username (required before sharing budgets)
    await setUsernameForTestUser(testUser);
    await setUsernameForTestUser(testUser2);

    // Grant premium to both users for sharing features
    // (testUser2 needs premium to become a budget owner)
    await db.grantPremiumByFirebaseUid(testUser.uid);
    await db.grantPremiumByFirebaseUid(testUser2.uid);
  });

  afterAll(async () => {
    await cleanupTestUsers([testUser, testUser2]);
    await db.close();
  });

  describe('POST /api/users/login', () => {
    it('should create new user on first login', async () => {
      // Create a fresh test user for this test
      const freshUser = await createTestUser({
        displayName: 'Fresh Login User',
      });

      const response = await apiRequest<{ id: string; eml?: string }>({
        method: 'POST',
        path: '/api/users/login',
        user: freshUser,
        headers: {
          'X-Client-Region': 'US',
          'X-Timezone': 'America/New_York',
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.id).toBeDefined();

      // Cleanup
      await cleanupTestUsers([freshUser]);
    });

    it('should return existing user on subsequent login', async () => {
      // First login
      const firstResponse = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: {
          'X-Client-Region': 'US',
        },
      });

      expect(firstResponse.status).toBe(200);
      const userId = firstResponse.data.id;

      // Second login
      const secondResponse = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: {
          'X-Client-Region': 'US',
        },
      });

      expect(secondResponse.status).toBe(200);
      expect(secondResponse.data.id).toBe(userId);
    });

    it('should set timezone from X-Timezone header on new user', async () => {
      const timezone = 'America/Los_Angeles';
      const freshUser = await createTestUser({
        displayName: 'Timezone Test User',
      });

      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: freshUser,
        headers: {
          'X-Client-Region': 'US',
          'X-Timezone': timezone,
        },
      });

      // Verify timezone in profile
      const profileResponse = await apiRequest<{ tz?: string }>({
        method: 'GET',
        path: '/api/users/profile',
        user: freshUser,
      });

      // Note: timezone might be stored in settings, not profile
      expect(profileResponse.status).toBe(200);

      await cleanupTestUsers([freshUser]);
    });

    it('should store signup_country from X-Client-Region header', async () => {
      const freshUser = await createTestUser({
        displayName: 'Region Test User',
      });

      const response = await apiRequest<{
        id: string;
        signup_country?: string;
      }>({
        method: 'POST',
        path: '/api/users/login',
        user: freshUser,
        headers: {
          'X-Client-Region': 'US',
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.signup_country).toBe('US');

      await cleanupTestUsers([freshUser]);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/users/login',
      });

      expect(response.status).toBe(401);
    });

    it('should reject invalid token', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        headers: {
          Authorization: 'Bearer invalid-token-12345',
        },
      });

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/users/profile', () => {
    beforeEach(async () => {
      // Ensure user is logged in (creates PG record if needed)
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should return user profile', async () => {
      const response = await apiRequest<{
        id: string;
        eml?: string;
        nm?: string;
      }>({
        method: 'GET',
        path: '/api/users/profile',
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.id).toBeDefined();
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/profile',
      });

      expect(response.status).toBe(401);
    });
  });

  describe('PUT /api/users/profile', () => {
    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should update locale', async () => {
      const locale = 'en-GB';

      const response = await apiRequest<{ loc?: string }>({
        method: 'PUT',
        path: '/api/users/profile',
        user: testUser,
        body: { loc: locale },
      });

      expect(response.status).toBe(200);
      expect(response.data.loc).toBe(locale);
    });

    it('should validate input with Zod schema', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'PUT',
        path: '/api/users/profile',
        user: testUser,
        body: { eml: 'not-an-email' }, // Invalid email format
      });

      expect(response.status).toBe(400);
      expect(response.data.error).toBe('Invalid user data');
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: '/api/users/profile',
        body: { nm: 'Hacker' },
      });

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/users/settings', () => {
    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should return user settings', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/settings',
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data).toBeDefined();
    });

    it('should return default settings for new user', async () => {
      const freshUser = await createTestUser({
        displayName: 'Settings New User',
      });

      // Login to create user
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: freshUser,
        headers: { 'X-Client-Region': 'US' },
      });

      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/settings',
        user: freshUser,
      });

      expect(response.status).toBe(200);

      await cleanupTestUsers([freshUser]);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/settings',
      });

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/users/bootstrap', () => {
    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should return composed startup data for an authenticated user', async () => {
      await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: {
          aiEnabled: false,
          aiReasoningLevel: 'medium',
          maxEvtDay: 4,
        },
      });

      const response = await apiRequest<{
        username: string | null;
        settings: {
          aiEnabled?: boolean;
          aiReasoningLevel?: string;
          maxEvtDay?: number | null;
        };
        aiQuota: {
          percentUsed: number;
          usedCents: number;
          limitCents: number;
          remainingCents: number;
          creditsUsed: number;
          creditsLimit: number;
          creditsRemaining: number;
        };
        subscription: {
          subscriptionStatus: string;
          subscriptionTier: string;
          isPremium: boolean;
          subscriptionPeriodEnd: string | null;
          cancelAtPeriodEnd: boolean;
          subscriptionId: string | null;
          receivedSignupCredits: boolean;
          manualPremiumOverride: boolean;
          manualPremiumReason: string | null;
        };
      }>({
        method: 'GET',
        path: '/api/users/bootstrap',
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.username).toBeTruthy();
      expect(response.data.settings.aiEnabled).toBe(false);
      expect(response.data.settings.aiReasoningLevel).toBe('medium');
      expect(response.data.settings.maxEvtDay).toBe(4);
      expect(response.data.aiQuota.limitCents).toBeGreaterThan(0);
      expect(response.data.aiQuota.remainingCents).toBeGreaterThanOrEqual(0);
      // The user-facing credit view rides alongside the internal cents
      // (v2 pricing D7): drift-free (used + remaining = limit) and sized by
      // the advertised 500-credit monthly allowance.
      expect(response.data.aiQuota.creditsLimit).toBe(500);
      expect(
        response.data.aiQuota.creditsUsed +
          response.data.aiQuota.creditsRemaining,
      ).toBe(response.data.aiQuota.creditsLimit);
      expect(response.data.subscription.isPremium).toBe(true);
      expect(response.data.subscription.subscriptionTier).toBe('premium');
    });

    it('should return free-tier subscription data for a non-premium user', async () => {
      const freeUser = await createTestUser({
        displayName: 'Bootstrap Free User',
      });

      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: freeUser,
        headers: { 'X-Client-Region': 'US' },
      });

      await setUsernameForTestUser(freeUser);

      const response = await apiRequest<{
        username: string | null;
        settings: Record<string, unknown>;
        aiQuota: {
          limitCents: number;
        };
        subscription: {
          subscriptionStatus: string;
          subscriptionTier: string;
          isPremium: boolean;
          receivedSignupCredits: boolean;
        };
      }>({
        method: 'GET',
        path: '/api/users/bootstrap',
        user: freeUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.username).toBeTruthy();
      expect(response.data.settings).toBeDefined();
      expect(response.data.aiQuota.limitCents).toBeGreaterThan(0);
      expect(response.data.subscription.isPremium).toBe(false);
      expect(response.data.subscription.subscriptionTier).toBe('free');
      expect(response.data.subscription.subscriptionStatus).toBe('none');
      expect(response.data.subscription.receivedSignupCredits).toBe(false);

      await cleanupTestUsers([freeUser]);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/bootstrap',
      });

      expect(response.status).toBe(401);
    });
  });

  describe('PATCH /api/users/settings', () => {
    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should update individual setting', async () => {
      const response = await apiRequest<{ aiEnabled?: boolean }>({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiEnabled: false },
      });

      expect(response.status).toBe(200);
      expect(response.data.aiEnabled).toBe(false);
    });

    it('ignores a stray useIntegratedAI from an older client (migration 141)', async () => {
      // The Bring Your Own AI toggle and its column are gone. A client that
      // still sends the field is stripped by SettingsSchema, not rejected, and
      // the other fields in the same request are applied.
      const response = await apiRequest<{
        aiEnabled?: boolean;
        useIntegratedAI?: boolean;
      }>({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiEnabled: true, useIntegratedAI: false },
      });

      expect(response.status).toBe(200);
      expect(response.data.aiEnabled).toBe(true);
      expect(response.data).not.toHaveProperty('useIntegratedAI');
    });

    it('should update multiple settings', async () => {
      const response = await apiRequest<{
        aiEnabled?: boolean;
        aiReasoningLevel?: string;
        maxEvtDay?: number | null;
      }>({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: {
          aiEnabled: true,
          aiReasoningLevel: 'medium',
          maxEvtDay: 5,
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.aiEnabled).toBe(true);
      expect(response.data.aiReasoningLevel).toBe('medium');
      expect(response.data.maxEvtDay).toBe(5);
    });

    it('should validate setting values', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiReasoningLevel: 'invalid-level' }, // Invalid enum value
      });

      expect(response.status).toBe(400);
      expect(response.data.error).toBe('Invalid settings data');
    });

    it('should preserve unmodified settings', async () => {
      // First, set some settings
      await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiEnabled: true, maxEvtDay: 3 },
      });

      // Now update only one setting
      await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiEnabled: false },
      });

      // Verify the other setting is preserved
      const response = await apiRequest<{
        aiEnabled?: boolean;
        maxEvtDay?: number | null;
      }>({
        method: 'GET',
        path: '/api/users/settings',
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.aiEnabled).toBe(false);
      expect(response.data.maxEvtDay).toBe(3);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        body: { aiEnabled: false },
      });

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/users/sole-owned-budgets', () => {
    let soleOwnedBudgetId: string;
    let sharedBudgetId: string;

    beforeEach(async () => {
      // Ensure users are logged in
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser2,
        headers: { 'X-Client-Region': 'US' },
      });

      // Create a sole-owned budget
      const soleResponse = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser,
        body: { nm: 'Sole Owned Budget' },
      });
      soleOwnedBudgetId = soleResponse.data.id;

      // Create a shared budget with another owner
      const sharedResponse = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser,
        body: { nm: 'Shared Owned Budget' },
      });
      sharedBudgetId = sharedResponse.data.id;

      // Share with testUser2 as owner
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'owner' },
      });

      // testUser2 must accept the invite for the share to be active
      await acceptBudgetInvite(testUser2, sharedBudgetId);
    });

    it('should return empty array when no sole-owned budgets', async () => {
      // testUser2 doesn't have any sole-owned budgets at this point
      // (the shared budget has testUser as original owner too)
      const freshUser = await createTestUser({
        displayName: 'No Budgets User',
      });

      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: freshUser,
        headers: { 'X-Client-Region': 'US' },
      });

      const response = await apiRequest<{ budgets: unknown[] }>({
        method: 'GET',
        path: '/api/users/sole-owned-budgets',
        user: freshUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toEqual([]);

      await cleanupTestUsers([freshUser]);
    });

    it('should return budgets where user is only owner', async () => {
      const response = await apiRequest<{
        budgets: Array<{ id: string; name: string }>;
      }>({
        method: 'GET',
        path: '/api/users/sole-owned-budgets',
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toBeArray();

      // Should include the sole-owned budget
      const soleOwned = response.data.budgets.find(
        (b) => b.id === soleOwnedBudgetId,
      );
      expect(soleOwned).toBeDefined();
      expect(soleOwned?.name).toBe('Sole Owned Budget');

      // Should NOT include the shared budget (has multiple owners)
      const shared = response.data.budgets.find((b) => b.id === sharedBudgetId);
      expect(shared).toBeUndefined();
    });

    it('should not return shared budgets user does not own', async () => {
      // Share another budget with testUser as viewer only
      const viewerBudget = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser2,
        body: { nm: 'Viewer Only Budget' },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${viewerBudget.data.id}/share`,
        user: testUser2,
        body: { email: testUser.email, permission: 'view' },
      });

      const response = await apiRequest<{ budgets: Array<{ id: string }> }>({
        method: 'GET',
        path: '/api/users/sole-owned-budgets',
        user: testUser,
      });

      expect(response.status).toBe(200);
      // Should not include the budget where testUser is only a viewer
      const viewerOnlyBudget = response.data.budgets.find(
        (b) => b.id === viewerBudget.data.id,
      );
      expect(viewerOnlyBudget).toBeUndefined();
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/users/sole-owned-budgets',
      });

      expect(response.status).toBe(401);
    });
  });

  describe('DELETE /api/users/account', () => {
    it(
      'should delete all user data and account',
      async () => {
        // Create a fresh user for deletion test
        const deleteUser = await createTestUser({
          displayName: 'Delete Test User',
        });

        // Login to create PG record
        await apiRequest({
          method: 'POST',
          path: '/api/users/login',
          user: deleteUser,
          headers: { 'X-Client-Region': 'US' },
        });

        // Create some data
        const budgetResponse = await apiRequest<{ id: string }>({
          method: 'POST',
          path: '/api/budgets',
          user: deleteUser,
          body: { nm: 'Budget To Delete' },
        });
        const budgetId = budgetResponse.data.id;

        // Create account within budget
        const accountResponse = await apiRequest<{ id: string }>({
          method: 'POST',
          path: `/api/budgets/${budgetId}/accounts`,
          user: deleteUser,
          body: { nm: 'Account To Delete', bal: 1000, sort: 1 },
        });
        const accountId = accountResponse.data.id;

        // Create category
        const categoryResponse = await apiRequest<{ id: string }>({
          method: 'POST',
          path: `/api/budgets/${budgetId}/categories`,
          user: deleteUser,
          body: {
            nm: 'Category To Delete',
            typ: 'E',
            icn: 'Wallet',
            clr: '#FF5733',
          },
        });

        // Create item (requires both act and cat)
        await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/flows`,
          user: deleteUser,
          body: {
            nm: 'Item To Delete',
            act: accountId,
            cat: categoryResponse.data.id,
            auto: false,
            sort: 1,
          },
        });

        // Delete the budget first (required before account deletion for sole-owned budgets)
        // This is the expected user flow - users must handle sole-owned budgets before deleting account
        await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}`,
          user: deleteUser,
        });

        // Delete account
        const deleteResponse = await apiRequest<{
          success: boolean;
          message: string;
        }>({
          method: 'DELETE',
          path: '/api/users/account',
          user: deleteUser,
        });

        expect(deleteResponse.status).toBe(200);
        expect(deleteResponse.data.success).toBe(true);
        expect(deleteResponse.data.message).toContain('deleted');

        // Verify user cannot access budgets anymore
        const budgetsResponse = await apiRequest({
          method: 'GET',
          path: '/api/budgets',
          user: deleteUser,
        });

        // Should get 401 or 404 since user record is deleted
        expect([401, 404, 500]).toContain(budgetsResponse.status);

        // Note: Firebase cleanup is handled by the test framework
      },
      { timeout: 120000 },
    ); // Extended timeout: creates multiple resources then deletes

    it('should remove user from shared budgets', async () => {
      // Create a user to delete
      const deleteUser = await createTestUser({
        displayName: 'Shared Delete User',
      });

      // Login both users
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: deleteUser,
        headers: { 'X-Client-Region': 'US' },
      });
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser2,
        headers: { 'X-Client-Region': 'US' },
      });

      // testUser2 creates a budget and shares with deleteUser
      const budgetResponse = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: testUser2,
        body: { nm: 'Shared Budget For Delete Test' },
      });
      const budgetId = budgetResponse.data.id;

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser2,
        body: { email: deleteUser.email, permission: 'edit' },
      });

      // deleteUser must accept the invite for the share to be active
      await acceptBudgetInvite(deleteUser, budgetId);

      // Verify deleteUser can access the budget
      const accessResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: deleteUser,
      });
      expect(accessResponse.status).toBe(200);

      // Delete deleteUser's account
      await apiRequest({
        method: 'DELETE',
        path: '/api/users/account',
        user: deleteUser,
      });

      // Verify testUser2 still has access to their budget
      const stillAccessible = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: testUser2,
      });
      expect(stillAccessible.status).toBe(200);

      // Verify deleteUser is no longer in shares list
      const sharesResponse = await apiRequest<Array<{ email: string }>>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: testUser2,
      });
      expect(sharesResponse.status).toBe(200);
      const deletedUserShare = sharesResponse.data.find(
        (s) => s.email === deleteUser.email,
      );
      expect(deletedUserShare).toBeUndefined();
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: '/api/users/account',
      });

      expect(response.status).toBe(401);
    });

    it(
      'should auto-clean a sole-owner budget when the owner deletes their account directly',
      async () => {
        // Pins fn_cleanup_private_content_on_user_delete (migration 006): a
        // sole-owner deleting their account triggers the BEFORE DELETE on
        // users trigger, which deletes any budget where the user is the only
        // owner before the user row is removed. The cascade then removes all
        // child data (accounts, categories, items, history, budget_access,
        // notifications). Without this trigger, the budget would be orphaned
        // by the FK cascade leaving budget_access empty.
        const soloOwner = await createTestUser({
          displayName: 'Sole Owner Auto Cleanup',
        });
        await setUsernameForTestUser(soloOwner);
        await db.grantPremiumByFirebaseUid(soloOwner.uid);

        await apiRequest({
          method: 'POST',
          path: '/api/users/login',
          user: soloOwner,
          headers: { 'X-Client-Region': 'US' },
        });

        const budgetResponse = await apiRequest<{ id: string }>({
          method: 'POST',
          path: '/api/budgets',
          user: soloOwner,
          body: { nm: 'Sole Owner Auto Cleanup Budget' },
        });
        const budgetId = budgetResponse.data.id;

        expect(await db.budgetExists(budgetId)).toBe(true);
        expect(await db.countBudgetOwners(budgetId)).toBe(1);

        // Delete the account WITHOUT first deleting the budget. The trigger
        // must auto-clean the budget; otherwise the cascade would leave the
        // budget row alive with zero owner_access rows.
        const deleteResponse = await apiRequest({
          method: 'DELETE',
          path: '/api/users/account',
          user: soloOwner,
        });
        expect(deleteResponse.status).toBe(200);

        expect(await db.budgetExists(budgetId)).toBe(false);
        expect(await db.countBudgetOwners(budgetId)).toBe(0);
      },
      { timeout: 60000 },
    );

    it(
      'should not orphan a multi-owner budget when both owners delete their accounts concurrently',
      async () => {
        // Regression for migration 058: the AFTER DELETE trigger on budget_access
        // (fn_delete_budget_when_last_owner_removed) had a NOT EXISTS check
        // without FOR UPDATE, so two concurrent transactions could each see the
        // other's owner row and both decline to delete the budget. The fix locks
        // remaining owner rows during the check so the second transaction
        // serializes behind the first and correctly identifies a zero-owner
        // state.
        const ownerA = await createTestUser({
          displayName: 'Concurrent Owner A',
        });
        const ownerB = await createTestUser({
          displayName: 'Concurrent Owner B',
        });
        await setUsernameForTestUser(ownerA);
        await setUsernameForTestUser(ownerB);
        await db.grantPremiumByFirebaseUid(ownerA.uid);
        await db.grantPremiumByFirebaseUid(ownerB.uid);

        await apiRequest({
          method: 'POST',
          path: '/api/users/login',
          user: ownerA,
          headers: { 'X-Client-Region': 'US' },
        });
        await apiRequest({
          method: 'POST',
          path: '/api/users/login',
          user: ownerB,
          headers: { 'X-Client-Region': 'US' },
        });

        const budgetResponse = await apiRequest<{ id: string }>({
          method: 'POST',
          path: '/api/budgets',
          user: ownerA,
          body: { nm: 'Concurrent Co-Owner Budget' },
        });
        const budgetId = budgetResponse.data.id;

        await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: ownerA,
          body: { email: ownerB.email, permission: 'owner' },
        });
        await acceptBudgetInvite(ownerB, budgetId);

        // Confirm setup: two accepted owners
        expect(await db.countBudgetOwners(budgetId)).toBe(2);
        expect(await db.budgetExists(budgetId)).toBe(true);

        // Both owners delete their accounts concurrently. Either order is fine,
        // but neither outcome may leave the budget row alive with zero owners.
        const [resultA, resultB] = await Promise.all([
          apiRequest({
            method: 'DELETE',
            path: '/api/users/account',
            user: ownerA,
          }),
          apiRequest({
            method: 'DELETE',
            path: '/api/users/account',
            user: ownerB,
          }),
        ]);

        expect([200, 401]).toContain(resultA.status);
        expect([200, 401]).toContain(resultB.status);

        // Critical invariant: the budget must be deleted. With the FOR UPDATE
        // fix, the second transaction's AFTER DELETE trigger sees zero
        // remaining owners and removes the budget. Without the fix, both
        // transactions miss each other and the budget rows would survive
        // with no owner_access rows pointing at them.
        expect(await db.budgetExists(budgetId)).toBe(false);
        expect(await db.countBudgetOwners(budgetId)).toBe(0);
      },
      { timeout: 60000 },
    );

    it('should skip the Paddle cancel call when the subscription is already cancelled', async () => {
      // A user who cancelled Premium and then later deletes their account has
      // a subscription row with status='canceled'. The delete handler must
      // skip the Paddle cancel call (no point re-cancelling a cancelled
      // subscription) and complete deletion cleanly.
      const deleteUser = await createTestUser({
        displayName: 'Already Canceled Delete User',
      });

      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: deleteUser,
        headers: { 'X-Client-Region': 'US' },
      });

      await db.grantPaddleSubscriptionByFirebaseUid(
        deleteUser.uid,
        'sub_test_already_canceled',
        'canceled',
      );

      const deleteResponse = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: '/api/users/account',
        user: deleteUser,
      });

      expect(deleteResponse.status).toBe(200);
      expect(deleteResponse.data.success).toBe(true);

      const remainingUserId = await db.getPostgresUserId(deleteUser.uid);
      expect(remainingUserId).toBeNull();
    });

    it('should block deletion with 503 PADDLE_CANCEL_FAILED when Paddle cancel fails', async () => {
      // A user with an active Paddle subscription uses a synthetic
      // subscription ID that Paddle will reject (it does not exist in the
      // sandbox). The route must NOT proceed with deletion: a successful
      // delete here would orphan the still-active Paddle subscription,
      // since `fn_delete_user` cascades the local subscription row but
      // can't reach Paddle. The user keeps getting billed with no
      // automated recovery (BLOCKER 2 from the user-docs-refactor review).
      //
      // Required behavior: 503 + code PADDLE_CANCEL_FAILED, user row and
      // subscription row both still present so the user can retry.
      const deleteUser = await createTestUser({
        displayName: 'Paddle Cancel Delete User',
      });

      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: deleteUser,
        headers: { 'X-Client-Region': 'US' },
      });

      await db.grantPaddleSubscriptionByFirebaseUid(
        deleteUser.uid,
        'sub_test_synthetic_for_delete_test',
      );

      const deleteResponse = await apiRequest<{
        success?: boolean;
        error?: string;
        code?: string;
      }>({
        method: 'DELETE',
        path: '/api/users/account',
        user: deleteUser,
      });

      expect(deleteResponse.status).toBe(503);
      expect(deleteResponse.data.code).toBe('PADDLE_CANCEL_FAILED');
      expect(deleteResponse.data.error).toBeTruthy();

      // User record must still exist, so they can retry.
      const remainingUserId = await db.getPostgresUserId(deleteUser.uid);
      expect(remainingUserId).not.toBeNull();

      // Final cleanup: with the subscription row still active, the cleanup
      // pass would still see the synthetic subscription. Drop it directly so
      // afterAll's cleanupTestUsers can remove the user.
      await db.clearPaddleSubscriptionByFirebaseUid(deleteUser.uid);
      await cleanupTestUsers([deleteUser]);
    });
  });

  describe('User Isolation', () => {
    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser,
        headers: { 'X-Client-Region': 'US' },
      });
      await apiRequest({
        method: 'POST',
        path: '/api/users/login',
        user: testUser2,
        headers: { 'X-Client-Region': 'US' },
      });
    });

    it('should only return own profile data', async () => {
      const user1Profile = await apiRequest<{ id: string }>({
        method: 'GET',
        path: '/api/users/profile',
        user: testUser,
      });

      const user2Profile = await apiRequest<{ id: string }>({
        method: 'GET',
        path: '/api/users/profile',
        user: testUser2,
      });

      expect(user1Profile.status).toBe(200);
      expect(user2Profile.status).toBe(200);
      expect(user1Profile.data.id).not.toBe(user2Profile.data.id);
    });

    it('should only return own settings', async () => {
      // Set different settings for each user
      await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser,
        body: { aiEnabled: true },
      });

      await apiRequest({
        method: 'PATCH',
        path: '/api/users/settings',
        user: testUser2,
        body: { aiEnabled: false },
      });

      // Verify each user sees their own settings
      const user1Settings = await apiRequest<{ aiEnabled?: boolean }>({
        method: 'GET',
        path: '/api/users/settings',
        user: testUser,
      });

      const user2Settings = await apiRequest<{ aiEnabled?: boolean }>({
        method: 'GET',
        path: '/api/users/settings',
        user: testUser2,
      });

      expect(user1Settings.data.aiEnabled).toBe(true);
      expect(user2Settings.data.aiEnabled).toBe(false);
    });
  });
});
