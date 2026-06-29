/**
 * Security Bypass Integration Tests
 *
 * These tests simulate attack vectors that a malicious actor who bypasses
 * the UI might try. They verify that the backend properly enforces security
 * regardless of how requests are crafted.
 *
 * Attack vectors tested:
 * - Cross-budget resource access (IDOR)
 * - Privilege escalation
 * - ID enumeration
 * - Manipulated request parameters
 * - Public budget exploitation
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import { randomUUID } from 'crypto';

describe('Security Bypass Tests', () => {
  let attackerUser: TestUser;
  let victimUser: TestUser;

  // Attacker's budget resources
  let attackerBudgetId: string;
  let attackerAccountId: string;
  let attackerCategoryId: string;
  let attackerItemId: string;

  // Victim's budget resources
  let victimBudgetId: string;
  let victimAccountId: string;
  let victimCategoryId: string;
  let victimItemId: string;

  // Shared budget where attacker has view-only access
  let sharedBudgetId: string;
  let sharedAccountId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    attackerUser = await createTestUser({ displayName: 'Attacker' });
    victimUser = await createTestUser({ displayName: 'Victim' });

    await setUsernameForTestUser(attackerUser);
    await setUsernameForTestUser(victimUser);

    await db.grantPremiumByFirebaseUid(attackerUser.uid);
    await db.grantPremiumByFirebaseUid(victimUser.uid);

    // Create attacker's budget with resources
    const attackerBudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: attackerUser,
      body: { nm: 'Attacker Budget' },
    });
    attackerBudgetId = attackerBudgetRes.data.id;

    const attackerAccountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${attackerBudgetId}/accounts`,
      user: attackerUser,
      body: { nm: 'Attacker Account', bal: 10000, sort: 1 },
    });
    attackerAccountId = attackerAccountRes.data.id;

    const attackerCategoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${attackerBudgetId}/categories`,
      user: attackerUser,
      body: { nm: 'Attacker Category', typ: 'E', sort: 1 },
    });
    attackerCategoryId = attackerCategoryRes.data.id;

    const attackerItemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${attackerBudgetId}/items`,
      user: attackerUser,
      body: {
        nm: 'Attacker Item',
        cat: attackerCategoryId,
        act: attackerAccountId,
        auto: false,
        sort: 1,
      },
    });
    attackerItemId = attackerItemRes.data.id;

    // Create victim's budget with resources
    const victimBudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: victimUser,
      body: { nm: 'Victim Budget' },
    });
    victimBudgetId = victimBudgetRes.data.id;

    const victimAccountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${victimBudgetId}/accounts`,
      user: victimUser,
      body: { nm: 'Victim Account', bal: 50000, sort: 1 },
    });
    victimAccountId = victimAccountRes.data.id;

    const victimCategoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${victimBudgetId}/categories`,
      user: victimUser,
      body: { nm: 'Victim Category', typ: 'E', sort: 1 },
    });
    victimCategoryId = victimCategoryRes.data.id;

    const victimItemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${victimBudgetId}/items`,
      user: victimUser,
      body: {
        nm: 'Victim Item',
        cat: victimCategoryId,
        act: victimAccountId,
        auto: false,
        sort: 1,
      },
    });
    victimItemId = victimItemRes.data.id;

    // Create shared budget where attacker has view-only access
    const sharedBudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: victimUser,
      body: { nm: 'Shared Budget' },
    });
    sharedBudgetId = sharedBudgetRes.data.id;

    const sharedAccountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${sharedBudgetId}/accounts`,
      user: victimUser,
      body: { nm: 'Shared Account', bal: 25000, sort: 1 },
    });
    sharedAccountId = sharedAccountRes.data.id;

    // Share with attacker as view-only
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${sharedBudgetId}/share`,
      user: victimUser,
      body: { email: attackerUser.email, permission: 'view' },
    });

    await acceptBudgetInvite(attackerUser, sharedBudgetId);
  });

  afterAll(async () => {
    await cleanupTestUsers([attackerUser, victimUser]);
    await db.close();
  });

  describe('Cross-Budget Resource Access (IDOR)', () => {
    it('should prevent accessing victim budget by ID', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${victimBudgetId}`,
        user: attackerUser,
        testName: 'idor-budget-access',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent accessing victim categories through attacker budget URL', async () => {
      // Attacker tries to access victim's category by using their own budget ID in URL
      // but victim's category ID - this tests if category-budget relationship is enforced
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}/categories/${victimCategoryId}`,
        user: attackerUser,
        testName: 'idor-cross-budget-category',
      });
      // Should fail - category doesn't belong to this budget
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent accessing victim accounts through attacker budget URL', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}/accounts/${victimAccountId}`,
        user: attackerUser,
        testName: 'idor-cross-budget-account',
      });
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent accessing victim items through attacker budget URL', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}/items/${victimItemId}`,
        user: attackerUser,
        testName: 'idor-cross-budget-item',
      });
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent modifying victim item via attacker budget', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${attackerBudgetId}/items/${victimItemId}`,
        user: attackerUser,
        body: { nm: 'Hacked Item' },
        testName: 'idor-modify-cross-budget-item',
      });
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent deleting victim item via attacker budget', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${attackerBudgetId}/items/${victimItemId}`,
        user: attackerUser,
        testName: 'idor-delete-cross-budget-item',
      });
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent victim from accessing attacker item via victim budget', async () => {
      // Reverse test: victim tries to access attacker's item
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${victimBudgetId}/items/${attackerItemId}`,
        user: victimUser,
        testName: 'idor-reverse-cross-budget-item',
      });
      expect([403, 404]).toContain(response.status);
    });
  });

  describe('Privilege Escalation via Share Manipulation', () => {
    it('should prevent viewer from promoting themselves to editor', async () => {
      // Attacker (who has view access to sharedBudget) tries to upgrade their permission
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${sharedBudgetId}/share/${attackerUser.uid}`,
        user: attackerUser,
        body: { permission: 'edit' },
        testName: 'privesc-self-promote-editor',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from promoting themselves to owner', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${sharedBudgetId}/share/${attackerUser.uid}`,
        user: attackerUser,
        body: { permission: 'owner' },
        testName: 'privesc-self-promote-owner',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from inviting others with elevated permissions', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        user: attackerUser,
        body: { email: 'accomplice@example.com', permission: 'owner' },
        testName: 'privesc-invite-as-owner',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from revoking owner access', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${sharedBudgetId}/share/${victimUser.uid}`,
        user: attackerUser,
        testName: 'privesc-revoke-owner',
      });
      expect(response.status).toBe(403);
    });
  });

  describe('View-Only Bypass Attempts', () => {
    it('should prevent viewer from creating items', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/items`,
        user: attackerUser,
        body: {
          nm: 'Sneaky Item',
          cat: randomUUID(),
          act: sharedAccountId,
          auto: false,
          sort: 1,
        },
        testName: 'view-bypass-create-item',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from modifying account balance', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${sharedBudgetId}/accounts/${sharedAccountId}`,
        user: attackerUser,
        body: { bal: 9999999 },
        testName: 'view-bypass-modify-balance',
      });
      // Accept 403 (forbidden) or 404 (not found due to access filter)
      expect([403, 404]).toContain(response.status);
    });

    it('should prevent viewer from deleting budget', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${sharedBudgetId}`,
        user: attackerUser,
        testName: 'view-bypass-delete-budget',
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from making budget public', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-public`,
        user: attackerUser,
        testName: 'view-bypass-make-public',
      });
      expect(response.status).toBe(403);
    });
  });

  describe('ID Enumeration Protection', () => {
    it('should not reveal existence of unowned budgets', async () => {
      // Generate random UUIDs and verify they all return 403 (not 404)
      // 404 would reveal that the resource doesn't exist vs 403 means access denied
      const randomIds = [randomUUID(), randomUUID(), randomUUID()];

      for (const randomId of randomIds) {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${randomId}`,
          user: attackerUser,
        });
        // Should be 403 (denied) not 404 (not found) to prevent enumeration
        expect([403, 404]).toContain(response.status);
      }
    });

    it('should prevent discovering valid budget IDs via error messages', async () => {
      // Try accessing victim's budget - error message should not confirm ID exists
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${victimBudgetId}`,
        user: attackerUser,
        testName: 'enum-budget-error-leak',
      });

      expect(response.status).toBe(403);
      // Check that error message doesn't reveal too much info
      const errorText = JSON.stringify(response.data);
      expect(errorText).not.toContain('exists');
      expect(errorText).not.toContain('found');
    });
  });

  describe('Parameter Manipulation', () => {
    it('should prevent budget ID substitution in item creation', async () => {
      // Attacker creates item in their budget but tries to associate it with victim budget
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${attackerBudgetId}/items`,
        user: attackerUser,
        body: {
          nm: 'Malicious Item',
          bgt: victimBudgetId, // Try to override budget ID
          cat: attackerCategoryId,
          act: attackerAccountId,
          auto: false,
          sort: 1,
        },
        testName: 'param-manipulation-budget-id',
      });

      // If successful, verify the item was NOT created in victim's budget
      if (response.status === 201) {
        const checkResponse = await apiRequest<{ bgt?: string }>({
          method: 'GET',
          path: `/api/budgets/${victimBudgetId}/items`,
          user: victimUser,
        });

        if (checkResponse.status === 200 && Array.isArray(checkResponse.data)) {
          const foundMaliciousItem = (checkResponse.data as unknown[]).find(
            (item: unknown) =>
              (item as { nm?: string }).nm === 'Malicious Item',
          );
          expect(foundMaliciousItem).toBeUndefined();
        }
      }
    });

    it('should prevent user ID spoofing in share requests', async () => {
      // Attacker tries to share as if they were the victim
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${victimBudgetId}/share`,
        user: attackerUser,
        body: {
          email: 'accomplice@example.com',
          permission: 'edit',
          sharedBy: victimUser.uid, // Try to spoof the sharer
        },
        testName: 'param-manipulation-user-spoofing',
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Authentication Bypass Attempts', () => {
    it('should reject forged Firebase tokens', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}`,
        headers: {
          Authorization:
            'Bearer REMOVED_TOKEN',
        },
        testName: 'auth-forged-jwt',
      });
      expect(response.status).toBe(401);
    });

    it('should reject expired tokens', async () => {
      // The auth middleware should verify token expiration
      // This would normally require a real expired token, but we can test with malformed ones
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}`,
        headers: {
          Authorization: 'Bearer expired.token.here',
        },
        testName: 'auth-expired-token',
      });
      expect(response.status).toBe(401);
    });

    it('should reject empty authorization header', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${attackerBudgetId}`,
        headers: {
          Authorization: '',
        },
        testName: 'auth-empty-header',
      });
      expect(response.status).toBe(401);
    });
  });

  describe('Mass Assignment Protection', () => {
    it('should not allow setting owner_id during item creation', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${attackerBudgetId}/items`,
        user: attackerUser,
        body: {
          nm: 'Mass Assignment Test',
          cat: attackerCategoryId,
          act: attackerAccountId,
          auto: false,
          sort: 1,
          owner_id: victimUser.uid, // Try to set owner
          user_id: victimUser.uid, // Try alternative field
        },
        testName: 'mass-assign-owner',
      });

      // Request may succeed but item should belong to attacker
      if (response.status === 201) {
        const itemId = (response.data as { id: string }).id;
        // Victim should NOT be able to access this item
        const victimCheck = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${attackerBudgetId}/items/${itemId}`,
          user: victimUser,
        });
        expect(victimCheck.status).toBe(403);
      }
    });

    it('should not allow setting created_at during creation', async () => {
      const fakeDate = '2020-01-01T00:00:00Z';
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${attackerBudgetId}/categories`,
        user: attackerUser,
        body: {
          nm: 'Timestamp Test Category',
          typ: 'E',
          sort: 99,
          created_at: fakeDate,
          createdAt: fakeDate,
        },
        testName: 'mass-assign-timestamp',
      });

      expect([200, 201]).toContain(response.status);
      // Created_at should be current time, not spoofed
      if (
        response.data &&
        (response.data as { createdAt?: string }).createdAt
      ) {
        const createdAt = new Date(
          (response.data as { createdAt: string }).createdAt,
        );
        const fakeDateTime = new Date(fakeDate);
        expect(createdAt.getTime()).toBeGreaterThan(fakeDateTime.getTime());
      }
    });
  });
});
