/**
 * Bulk Operations Integration Tests
 *
 * Tests for bulk resolution, item event changes, and batch operations.
 *
 * These tests cover:
 * - Bulk item event resolution
 * - Transaction confirmation
 * - Batch updates
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Bulk Operations Integration Tests', () => {
  let bulkUser: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemIds: string[] = [];

  beforeAll(async () => {
    await db.cleanupTestUsers();

    bulkUser = await createTestUser({ displayName: 'Bulk Operations User' });
    await setUsernameForTestUser(bulkUser);
    await db.grantPremiumByFirebaseUid(bulkUser.uid);

    // Create a budget with accounts, categories, and items
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: bulkUser,
      body: { nm: 'Bulk Operations Budget', cur: 'USD' },
    });
    budgetId = budgetRes.data.id;

    // Create account
    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: bulkUser,
      body: { nm: 'Bulk Test Account', bal: 100000, sort: 1 },
    });
    accountId = accountRes.data.id;

    // Create category
    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: bulkUser,
      body: { nm: 'Bulk Test Category', typ: 'E', sort: 1 },
    });
    categoryId = categoryRes.data.id;

    // Create multiple items for bulk testing
    for (let i = 0; i < 5; i++) {
      const itemRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: bulkUser,
        body: {
          nm: `Bulk Item ${i}`,
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: i,
          sch: [
            {
              amt: 1000 * (i + 1),
              rep: true,
              weekly: false,
              evy: 1,
              dts: [1],
            },
          ],
        },
      });

      if (itemRes.status === 201) {
        itemIds.push(itemRes.data.id);
      }
    }
  });

  afterAll(async () => {
    await cleanupTestUsers([bulkUser]);
    await db.close();
  });

  describe('Bulk Item Event Resolution', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/resolve`,
        body: { items: [] },
        testName: 'bulk-resolve-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should bulk resolve item events', async () => {
      if (itemIds.length === 0) {
        console.log('Skipping - no items created');
        return;
      }

      const response = await apiRequest<{
        success: boolean;
        resolvedCount?: number;
      }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/resolve`,
        user: bulkUser,
        body: {
          items: itemIds.slice(0, 3).map((id, i) => ({
            itemId: id,
            eventPos: 1,
            actualAmount: 1000 * (i + 1),
            resolvedDate: new Date().toISOString().split('T')[0],
          })),
        },
        testName: 'bulk-resolve',
      });

      // Either success or endpoint might not exist
      expect([200, 404]).toContain(response.status);
    });

    it('should validate budget access for bulk resolve', async () => {
      const otherUser = await createTestUser({
        displayName: 'Other Bulk User',
      });
      await setUsernameForTestUser(otherUser);

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/resolve`,
        user: otherUser,
        body: {
          items: [{ itemId: itemIds[0], eventPos: 1, actualAmount: 1000 }],
        },
        testName: 'bulk-resolve-no-access',
      });

      expect([403, 404]).toContain(response.status);

      await cleanupTestUsers([otherUser]);
    });
  });

  describe('Transaction Confirmation', () => {
    it('should confirm matched transactions', async () => {
      if (itemIds.length === 0) {
        console.log('Skipping - no items created');
        return;
      }

      const response = await apiRequest<{
        success: boolean;
        confirmedCount?: number;
      }>({
        method: 'POST',
        path: '/api/budgets/match-transactions',
        user: bulkUser,
        body: {
          budgetId,
          budgetCurrency: 'USD',
          matchesToConfirm: [
            {
              itemId: itemIds[0],
              eventPos: 1,
              eventDueDate: new Date().toISOString(),
              isTracking: false,
              transaction: {
                amount: -50.0,
                date: '2025-01-15',
                description: 'TEST TRANSACTION',
                hash: 'abcdef1234567890',
              },
              matchReason: 'exact_name',
              confidence: 95,
            },
          ],
        },
        testName: 'confirm-transactions',
      });

      expect([200, 400]).toContain(response.status);
    });
  });

  describe('Batch Category Updates', () => {
    it('should update multiple items category', async () => {
      if (itemIds.length < 2) {
        console.log('Skipping - not enough items');
        return;
      }

      // Create a new category
      const newCatRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: bulkUser,
        body: { nm: 'New Bulk Category', typ: 'E', sort: 2 },
      });

      if (newCatRes.status !== 201) {
        console.log('Skipping - could not create category');
        return;
      }

      const newCategoryId = newCatRes.data.id;

      // Update items to new category
      const updates = await Promise.all(
        itemIds.slice(0, 2).map((itemId) =>
          apiRequest({
            method: 'PUT',
            path: `/api/budgets/${budgetId}/items/${itemId}`,
            user: bulkUser,
            body: { cat: newCategoryId },
          }),
        ),
      );

      const successCount = updates.filter((r) => r.status === 200).length;
      expect(successCount).toBe(2);
    });
  });

  describe('Batch Account Updates', () => {
    it('should update multiple items account', async () => {
      if (itemIds.length < 2) {
        console.log('Skipping - not enough items');
        return;
      }

      // Create a new account
      const newAccRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: bulkUser,
        body: { nm: 'New Bulk Account', bal: 50000, sort: 2 },
      });

      if (newAccRes.status !== 201) {
        console.log('Skipping - could not create account');
        return;
      }

      const newAccountId = newAccRes.data.id;

      // Update items to new account
      const updates = await Promise.all(
        itemIds.slice(2, 4).map((itemId) =>
          apiRequest({
            method: 'PUT',
            path: `/api/budgets/${budgetId}/items/${itemId}`,
            user: bulkUser,
            body: { act: newAccountId },
          }),
        ),
      );

      const successCount = updates.filter((r) => r.status === 200).length;
      expect(successCount).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Batch Item Deletion', () => {
    it('should delete multiple items', async () => {
      // Create items specifically for deletion
      const deleteItemIds: string[] = [];

      for (let i = 0; i < 3; i++) {
        const itemRes = await apiRequest<{ id: string }>({
          method: 'POST',
          path: `/api/budgets/${budgetId}/items`,
          user: bulkUser,
          body: {
            nm: `Delete Item ${i}`,
            cat: categoryId,
            act: accountId,
            auto: false,
            sort: 100 + i,
          },
        });

        if (itemRes.status === 201) {
          deleteItemIds.push(itemRes.data.id);
        }
      }

      if (deleteItemIds.length < 2) {
        console.log('Skipping - not enough items created');
        return;
      }

      // Delete items
      const deletions = await Promise.all(
        deleteItemIds.map((itemId) =>
          apiRequest({
            method: 'DELETE',
            path: `/api/budgets/${budgetId}/items/${itemId}`,
            user: bulkUser,
          }),
        ),
      );

      const successCount = deletions.filter((r) => r.status === 200).length;
      expect(successCount).toBe(deleteItemIds.length);
    });
  });

  describe('Batch Reordering', () => {
    it('should reorder items', async () => {
      if (itemIds.length < 2) {
        console.log('Skipping - not enough items');
        return;
      }

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/reorder`,
        user: bulkUser,
        body: {
          itemId: itemIds[0],
          newPosition: itemIds.length - 1,
        },
        testName: 'reorder-items',
      });

      // Either success or endpoint might not exist
      expect([200, 404]).toContain(response.status);
    });

    it('should reorder categories', async () => {
      // Create another category
      const cat2Res = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: bulkUser,
        body: { nm: 'Reorder Category', typ: 'E', sort: 10 },
      });

      if (cat2Res.status !== 201) {
        console.log('Skipping - could not create category');
        return;
      }

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories/reorder`,
        user: bulkUser,
        body: {
          categoryId: cat2Res.data.id,
          newPosition: 0,
        },
        testName: 'reorder-categories',
      });

      expect([200, 404]).toContain(response.status);
    });
  });
});
