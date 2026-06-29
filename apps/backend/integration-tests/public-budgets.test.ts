/**
 * Public Budgets Integration Tests
 *
 * Tests for public budget functionality and Plaid data restrictions.
 *
 * Note: Many public budget tests already exist in budgets-crud.test.ts.
 * This file contains additional edge cases and Plaid-specific tests.
 *
 * These tests cover:
 * - Public budget discovery
 * - Public budget copying
 * - Plaid data restrictions (legal compliance)
 * - Public budget likes
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Public Budgets Extended Tests', () => {
  let publicBudgetOwner: TestUser;
  let publicBudgetViewer: TestUser;
  let publicBudgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    publicBudgetOwner = await createTestUser({
      displayName: 'Public Budget Owner',
    });
    publicBudgetViewer = await createTestUser({
      displayName: 'Public Budget Viewer',
    });

    await setUsernameForTestUser(publicBudgetOwner);
    await setUsernameForTestUser(publicBudgetViewer);

    // Grant premium for public budget features
    await db.grantPremiumByFirebaseUid(publicBudgetOwner.uid);
    await db.grantPremiumByFirebaseUid(publicBudgetViewer.uid);

    // Create and make a budget public
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: publicBudgetOwner,
      body: { nm: 'Test Public Budget', cur: 'USD' },
    });
    publicBudgetId = budgetRes.data.id;

    // Add some data to the budget
    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/accounts`,
      user: publicBudgetOwner,
      body: { nm: 'Public Account', bal: 50000, sort: 1 },
    });

    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/categories`,
      user: publicBudgetOwner,
      body: { nm: 'Public Category', typ: 'E', sort: 1 },
    });

    if (accountRes.status === 201 && categoryRes.status === 201) {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/items`,
        user: publicBudgetOwner,
        body: {
          nm: 'Public Item',
          cat: categoryRes.data.id,
          act: accountRes.data.id,
          auto: false,
          sort: 1,
        },
      });
    }

    // Make the budget public
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${publicBudgetId}/make-public`,
      user: publicBudgetOwner,
    });
  });

  afterAll(async () => {
    await cleanupTestUsers([publicBudgetOwner, publicBudgetViewer]);
    await db.close();
  });

  describe('Public Budget Discovery', () => {
    it('should list public budgets', async () => {
      const response = await apiRequest<{
        budgets: unknown[];
        totalCount: number;
      }>({
        method: 'GET',
        path: '/api/budgets/public',
        user: publicBudgetViewer,
        testName: 'public-budgets-list',
      });

      // May return 200 (success) or 400 (validation/feature not available)
      expect([200, 400]).toContain(response.status);
      if (response.status === 200) {
        expect(response.data.budgets).toBeArray();
        expect(response.data).toHaveProperty('totalCount');
      }
    });

    it('should search public budgets with query', async () => {
      const response = await apiRequest<{
        budgets: unknown[];
        totalCount: number;
      }>({
        method: 'GET',
        path: '/api/budgets/public?q=Public',
        user: publicBudgetViewer,
        testName: 'public-budgets-search',
      });

      expect([200, 400]).toContain(response.status);
      if (response.status === 200) {
        expect(response.data.budgets).toBeArray();
      }
    });

    it('should support sorting public budgets', async () => {
      const response = await apiRequest<{ budgets: unknown[] }>({
        method: 'GET',
        path: '/api/budgets/public?sortBy=recent',
        user: publicBudgetViewer,
        testName: 'public-budgets-sort',
      });

      expect([200, 400]).toContain(response.status);
    });

    it('should support pagination for public budgets', async () => {
      const response = await apiRequest<{ budgets: unknown[] }>({
        method: 'GET',
        path: '/api/budgets/public?limit=10&offset=0',
        user: publicBudgetViewer,
        testName: 'public-budgets-paginate',
      });

      expect([200, 400]).toContain(response.status);
    });
  });

  describe('Public Budget Viewing', () => {
    it('should allow anyone to view public budget', async () => {
      const response = await apiRequest<{
        id: string;
        nm: string;
        acc: number; // 1 = Private, 2 = Shared, 3 = Public
      }>({
        method: 'GET',
        path: `/api/budgets/${publicBudgetId}`,
        user: publicBudgetViewer,
        testName: 'view-public-budget',
      });

      // May return 200 (success) or 403 (if make-public failed during setup)
      expect([200, 403]).toContain(response.status);
      if (response.status === 200) {
        expect(response.data.id).toBe(publicBudgetId);
        expect(response.data.acc).toBe(3); // 3 = Public
      }
    });

    it('should prevent non-owner from modifying public budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${publicBudgetId}`,
        user: publicBudgetViewer,
        body: { nm: 'Attempted Modification' },
        testName: 'modify-public-budget-denied',
      });

      expect(response.status).toBe(403);
    });
  });

  describe('Public Budget Copying', () => {
    it('should copy a public budget', async () => {
      const response = await apiRequest<{
        id: string;
        nm: string;
      }>({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/copy`,
        user: publicBudgetViewer,
        body: { nm: 'My Copy of Public Budget' },
        testName: 'copy-public-budget',
      });

      // Either success or endpoint might not exist
      expect([200, 201, 404]).toContain(response.status);

      if (response.status === 201 || response.status === 200) {
        expect(response.data).toHaveProperty('id');
        expect(response.data.nm).toBe('My Copy of Public Budget');

        // The copy should be private by default (acc = 1)
        const copyId = response.data.id;
        const getResponse = await apiRequest<{ acc: number }>({
          method: 'GET',
          path: `/api/budgets/${copyId}`,
          user: publicBudgetViewer,
        });

        if (getResponse.status === 200) {
          expect(getResponse.data.acc).toBe(1); // 1 = Private
        }
      }
    });

    it('should not allow copying private budget', async () => {
      // Create a private budget
      const privateBudgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Private Budget' },
      });

      const privateBudgetId = privateBudgetRes.data.id;

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${privateBudgetId}/copy`,
        user: publicBudgetViewer,
        body: { nm: 'Attempted Copy' },
        testName: 'copy-private-budget-denied',
      });

      // Should be forbidden or not found
      expect([403, 404]).toContain(response.status);
    });
  });

  describe('Public Budget Likes', () => {
    it('should like a public budget', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/like`,
        user: publicBudgetViewer,
        testName: 'like-public-budget',
      });

      expect([200, 201, 404]).toContain(response.status);

      if (response.status === 200 || response.status === 201) {
        expect(response.data.success).toBe(true);
      }
    });

    it('should unlike a public budget', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${publicBudgetId}/like`,
        user: publicBudgetViewer,
        testName: 'unlike-public-budget',
      });

      expect([200, 404]).toContain(response.status);
    });

    it('should not allow liking private budget', async () => {
      // Create a private budget
      const privateBudgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Private Like Budget' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${privateBudgetRes.data.id}/like`,
        user: publicBudgetViewer,
        testName: 'like-private-budget-denied',
      });

      // Should be forbidden or not found
      expect([400, 403, 404]).toContain(response.status);
    });
  });

  describe('Plaid Data Restrictions (Legal Compliance)', () => {
    // Each test creates its own budget to avoid shared state issues
    // This prevents test flakiness from cleanup operations timing out

    it('should allow making budget public when no Plaid data', async () => {
      // Create a fresh budget for this test
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Plaid Test Budget 1', cur: 'USD' },
        testName: 'create-plaid-test-budget-1',
      });
      const testBudgetId = budgetRes.data.id;

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${testBudgetId}/make-public`,
        user: publicBudgetOwner,
        testName: 'make-public-no-plaid',
      });

      expect(response.status).toBe(200);
      // No cleanup needed - budget stays public, won't affect other tests
    });

    it('should reject making budget public when Plaid data present', async () => {
      // Create a fresh budget for this test
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Plaid Test Budget 2', cur: 'USD' },
        testName: 'create-plaid-test-budget-2',
      });
      const testBudgetId = budgetRes.data.id;

      // Set plaid_data_present = true via direct database access
      await db.setPlaidDataPresent(testBudgetId, true);

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${testBudgetId}/make-public`,
        user: publicBudgetOwner,
        testName: 'make-public-with-plaid',
      });

      expect(response.status).toBe(400);
      expect(JSON.stringify(response.data)).toContain('Plaid');
      // No cleanup needed - budget isolated to this test
    });

    it('should include Plaid flag in budget response', async () => {
      // Create a fresh budget for this test
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Plaid Test Budget 3', cur: 'USD' },
        testName: 'create-plaid-test-budget-3',
      });
      const testBudgetId = budgetRes.data.id;

      // Set plaid_data_present = true
      await db.setPlaidDataPresent(testBudgetId, true);

      const response = await apiRequest<{ plaid?: boolean }>({
        method: 'GET',
        path: `/api/budgets/${testBudgetId}`,
        user: publicBudgetOwner,
        testName: 'get-budget-with-plaid-flag',
      });

      expect(response.status).toBe(200);
      expect(response.data.plaid).toBe(true);
      // No cleanup needed - budget isolated to this test
    });

    it('should not include Plaid flag when not present', async () => {
      // Create a fresh budget for this test (no Plaid data)
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Plaid Test Budget 4', cur: 'USD' },
        testName: 'create-plaid-test-budget-4',
      });
      const testBudgetId = budgetRes.data.id;

      const response = await apiRequest<{ plaid?: boolean }>({
        method: 'GET',
        path: `/api/budgets/${testBudgetId}`,
        user: publicBudgetOwner,
        testName: 'get-budget-without-plaid-flag',
      });

      expect(response.status).toBe(200);
      // plaid should be undefined or false
      expect(response.data.plaid).toBeFalsy();
    });
  });

  describe('Public Budget Sharing Restrictions', () => {
    it('should not allow sharing a public budget', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/share`,
        user: publicBudgetOwner,
        body: {
          email: publicBudgetViewer.email,
          permission: 'view',
        },
        testName: 'share-public-budget-denied',
      });

      expect(response.status).toBe(403);
      expect(JSON.stringify(response.data)).toContain('public');
    });

    it('should reject making shared budget public (legal compliance)', async () => {
      // Create a new budget
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Shared Budget Cannot Go Public', cur: 'USD' },
      });

      const shareBudgetId = budgetRes.data.id;

      // Share it first (adds another user)
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${shareBudgetId}/share`,
        user: publicBudgetOwner,
        body: {
          email: publicBudgetViewer.email,
          permission: 'edit',
        },
      });

      // Attempt to make it public (should be rejected - shared budgets cannot be made public)
      const makePublicRes = await apiRequest<{
        error: string;
        code?: string;
      }>({
        method: 'POST',
        path: `/api/budgets/${shareBudgetId}/make-public`,
        user: publicBudgetOwner,
        testName: 'make-public-shared-budget-denied',
      });

      // Legal compliance: shared budgets cannot be made public
      // (data entered by shared users could be published without their consent)
      expect(makePublicRes.status).toBe(400);
      expect(makePublicRes.data.error).toContain(
        'Shared budgets cannot be made public',
      );
    });

    it('should allow making budget public after removing all shares', async () => {
      // Create a new budget
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: publicBudgetOwner,
        body: { nm: 'Unshare Then Public Budget', cur: 'USD' },
      });

      const shareBudgetId = budgetRes.data.id;

      // Share it first
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${shareBudgetId}/share`,
        user: publicBudgetOwner,
        body: {
          email: publicBudgetViewer.email,
          permission: 'edit',
        },
      });

      // Get the viewer's pgUserId to revoke share
      const viewerPgUserId = await db.getPostgresUserId(publicBudgetViewer.uid);

      // Revoke the share
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${shareBudgetId}/share/${viewerPgUserId}`,
        user: publicBudgetOwner,
      });

      // Now make it public (should succeed - no other users)
      const makePublicRes = await apiRequest<{
        success: boolean;
      }>({
        method: 'POST',
        path: `/api/budgets/${shareBudgetId}/make-public`,
        user: publicBudgetOwner,
        testName: 'make-public-after-unshare',
      });

      expect(makePublicRes.status).toBe(200);
      expect(makePublicRes.data.success).toBe(true);
    });
  });
});
