#!/usr/bin/env bun
/**
 * Item Event Changes Lifecycle Integration Tests
 *
 * Tests for the full lifecycle of item event changes:
 * - GET /api/budgets/:budgetId/changes - List all changes
 * - GET /api/budgets/:budgetId/items/:itemId/changes - Get changes for item
 * - GET /api/budgets/:budgetId/items/:itemId/changes/:position - Get change at position
 * - POST /api/budgets/:budgetId/changes - Create/upsert change
 * - PUT /api/budgets/:budgetId/changes/:id - Update change
 * - POST /api/budgets/:budgetId/changes/:id/transaction - Add transaction
 * - POST /api/budgets/:budgetId/changes/:id/mark-history - Mark as history
 * - POST /api/budgets/:budgetId/changes/:id/restore - Restore from history
 * - DELETE /api/budgets/:budgetId/changes/:id - Delete change
 * - DELETE /api/budgets/:budgetId/items/:itemId/changes/:position - Delete by position
 * - POST /api/budgets/:budgetId/items/events/changes/bulk - Bulk upsert
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

interface ItemEventChange {
  id: string;
  itemId: string;
  pos: number;
  amt?: number;
  inHistory?: boolean;
  txs?: unknown[];
}

describe('Item Event Changes Lifecycle', () => {
  console.log('\n========================================');
  console.log('Item Event Changes Lifecycle Tests');
  console.log('========================================\n');

  let testUser: TestUser;
  let testUser2: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;

  beforeAll(async () => {
    // Create test users
    console.log('\x1b[34mCreating test users...\x1b[0m');
    testUser = await createTestUser({ displayName: 'Changes Test User' });
    testUser2 = await createTestUser({ displayName: 'Changes Test User 2' });
    console.log('\x1b[32m✓ Created test users\x1b[0m');

    // Set username (required before sharing budgets)
    await setUsernameForTestUser(testUser);

    // Login users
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

    // Create budget, account, category, item ONCE for all tests
    // Each test uses unique position numbers (YYYYMMDD) so they don't conflict
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: testUser,
      body: { nm: 'Changes Test Budget' },
    });
    budgetId = budgetRes.data.id;

    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: testUser,
      body: { nm: 'Test Account', bal: 10000, sort: 1 },
    });
    accountId = accountRes.data.id;

    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: testUser,
      body: { nm: 'Test Category', typ: 'E' },
    });
    categoryId = categoryRes.data.id;

    // Create item with schedule (generates positions)
    const itemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user: testUser,
      body: {
        nm: 'Test Item',
        cat: categoryId,
        act: accountId,
        auto: false,
        sort: 1,
        sch: [{
          amt: 5000, // $50
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1, 15], // 1st and 15th of each month
        }],
      },
    });
    itemId = itemRes.data.id;
  });

  afterAll(async () => {
    console.log('\x1b[34mCleaning up test users...\x1b[0m');
    await cleanupTestUsers([testUser, testUser2]);
    console.log('\x1b[32m✓ Cleanup complete\x1b[0m');
  });

  describe('GET /api/budgets/:budgetId/changes', () => {
    it('should return all changes for budget', async () => {
      // Create a change first
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId,
          pos: 20250101, // YYYYMMDD format
          amt: 5000,
        },
      });

      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data).toBeArray();
    });

    it('should filter by includeInHistory parameter', async () => {
      // Create and mark a change as in history
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId,
          pos: 20250115,
          amt: 5000,
        },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${createRes.data.id}/mark-history`,
        user: testUser,
      });

      // Get without includeInHistory
      const withoutHistory = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
      });

      // Get with includeInHistory
      const withHistory = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes?includeInHistory=true`,
        user: testUser,
      });

      expect(withoutHistory.status).toBe(200);
      expect(withHistory.status).toBe(200);
    });

    it('should require budget access', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('GET /api/budgets/:budgetId/items/:itemId/changes', () => {
    it('should return changes for specific item', async () => {
      // Create changes for this item
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250101, amt: 5000 },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250115, amt: 7500 },
      });

      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data).toBeArray();
      expect(response.data.length).toBe(2);
    });

    it('should return empty array for item with no changes', async () => {
      // Create a new item without changes
      const newItemRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: testUser,
        body: {
          nm: 'No Changes Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 2,
        },
      });

      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${newItemRes.data.id}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data).toBeArray();
      expect(response.data.length).toBe(0);
    });
  });

  describe('GET /api/budgets/:budgetId/items/:itemId/changes/:position', () => {
    it('should return change at specific position', async () => {
      const position = 20250201;
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: position, amt: 5000 },
      });

      const response = await apiRequest<ItemEventChange>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/${position}`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.pos).toBe(position);
    });

    it('should return 404 for non-existent position', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/99999999`,
        user: testUser,
      });

      expect(response.status).toBe(404);
    });

    it('should validate position is a number', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/not-a-number`,
        user: testUser,
      });

      expect(response.status).toBe(400);
    });
  });

  describe('POST /api/budgets/:budgetId/changes', () => {
    it('should create new change', async () => {
      const response = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId,
          pos: 20250301,
          amt: 10000,
        },
      });

      expect(response.status).toBe(201);
      expect(response.data.id).toBeDefined();
      expect(response.data.amt).toBe(10000);
    });

    it('should update existing change at same position (upsert)', async () => {
      const position = 20250315;

      // Create
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: position, amt: 5000 },
      });

      // Upsert with new amount
      const response = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: position, amt: 7500 },
      });

      expect(response.status).toBe(201);
      expect(response.data.amt).toBe(7500);
    });

    it('should validate with Zod schema', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          // Missing required itemId
          pos: 20250401,
          amt: 5000,
        },
      });

      expect(response.status).toBe(400);
    });

    it('should require edit permission', async () => {
      // Share with testUser2 as viewer
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser2,
        body: { itemId, pos: 20250401, amt: 5000 },
      });

      expect(response.status).toBe(403);
    });

    it('should store transactions when provided', async () => {
      const response = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId,
          pos: 20250415,
          amt: 5000,
          txs: [
            {
              id: `tx-${Date.now()}-1`,
              amount: 2500,
              date: new Date().toISOString(),
              description: 'Test transaction 1',
            },
            {
              id: `tx-${Date.now()}-2`,
              amount: 2500,
              date: new Date().toISOString(),
              description: 'Test transaction 2',
            },
          ],
        },
      });

      expect(response.status).toBe(201);
      expect(response.data.txs).toBeArray();
      expect(response.data.txs?.length).toBe(2);
    });
  });

  describe('PUT /api/budgets/:budgetId/changes/:id', () => {
    let changeId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250501, amt: 5000 },
      });
      changeId = createRes.data.id;
    });

    it('should update existing change', async () => {
      const response = await apiRequest<ItemEventChange>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
        body: { amt: 7500 },
      });

      expect(response.status).toBe(200);
      expect(response.data.amt).toBe(7500);
    });

    it('should return 404 for non-existent change', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/00000000-0000-0000-0000-000000000000`,
        user: testUser,
        body: { amt: 5000 },
      });

      expect(response.status).toBe(404);
    });

    it('should update transactions when provided', async () => {
      const response = await apiRequest<ItemEventChange>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
        body: {
          amt: 10000,
          txs: [
            {
              id: `tx-${Date.now()}-updated`,
              amount: 10000,
              date: new Date().toISOString(),
              description: 'Updated transaction',
            },
          ],
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.txs).toBeArray();
    });

    it('should require edit permission', async () => {
      // Share as viewer
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser2,
        body: { amt: 9999 },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/budgets/:budgetId/changes/:id/transaction', () => {
    let changeId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250601, amt: 10000 },
      });
      changeId = createRes.data.id;
    });

    it('should add transaction to change', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/transaction`,
        user: testUser,
        body: {
          amount: 5000,
          date: new Date().toISOString(),
          description: 'Added transaction',
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });

    it('should validate transaction data', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/transaction`,
        user: testUser,
        body: {
          // Missing required fields
          amt: 'not-a-number',
        },
      });

      expect(response.status).toBe(400);
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/transaction`,
        user: testUser2,
        body: { amt: 5000, date: new Date().toISOString() },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/budgets/:budgetId/changes/:id/mark-history', () => {
    let changeId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250701, amt: 5000 },
      });
      changeId = createRes.data.id;
    });

    it('should mark change as in history', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/mark-history`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/mark-history`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/budgets/:budgetId/changes/:id/restore', () => {
    let changeId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250801, amt: 5000 },
      });
      changeId = createRes.data.id;

      // Mark as history first
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/mark-history`,
        user: testUser,
      });
    });

    it('should restore change from history', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/restore`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/restore`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('DELETE /api/budgets/:budgetId/changes/:id', () => {
    let changeId: string;

    beforeEach(async () => {
      const createRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20250901, amt: 5000 },
      });
      changeId = createRes.data.id;
    });

    it('should delete change by ID', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);

      // Verify it's gone
      const getResponse = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes`,
        user: testUser,
      });

      const deleted = getResponse.data.find(c => c.id === changeId);
      expect(deleted).toBeUndefined();
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('DELETE /api/budgets/:budgetId/items/:itemId/changes/:position', () => {
    const position = 20251001;

    beforeEach(async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: position, amt: 5000 },
      });
    });

    it('should delete change by item ID and position', async () => {
      const response = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/${position}`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.success).toBe(true);
    });

    it('should validate position is a number', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/not-a-number`,
        user: testUser,
      });

      expect(response.status).toBe(400);
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}/changes/${position}`,
        user: testUser2,
      });

      expect(response.status).toBe(403);
    });
  });

  describe('POST /api/budgets/:budgetId/items/events/changes/bulk', () => {
    it('should bulk upsert multiple changes', async () => {
      const response = await apiRequest<{ count?: number }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/events/changes/bulk`,
        user: testUser,
        body: {
          changes: [
            { itemId, pos: 20251101, amt: 5000 },
            { itemId, pos: 20251115, amt: 7500 },
            { itemId, pos: 20251201, amt: 10000 },
          ],
        },
      });

      expect(response.status).toBe(201);
    });

    it('should validate each change in array', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/events/changes/bulk`,
        user: testUser,
        body: {
          changes: [
            { itemId, pos: 20251201, amt: 5000 },
            { pos: 20251215, amt: 5000 }, // Missing itemId
          ],
        },
      });

      expect(response.status).toBe(400);
    });

    it('should reject if changes is not an array', async () => {
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/events/changes/bulk`,
        user: testUser,
        body: {
          changes: 'not-an-array',
        },
      });

      expect(response.status).toBe(400);
      expect(response.data.error).toContain('array');
    });

    it('should require edit permission', async () => {
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: testUser,
        body: { email: testUser2.email, permission: 'view' },
      });

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items/events/changes/bulk`,
        user: testUser2,
        body: {
          changes: [{ itemId, pos: 20251201, amt: 5000 }],
        },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('Full lifecycle', () => {
    it('should create -> update -> mark-history -> restore -> delete', async () => {
      // 1. Create
      const createRes = await apiRequest<{ id: string; amt: number }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, pos: 20260101, amt: 5000 },
      });

      expect(createRes.status).toBe(201);
      const changeId = createRes.data.id;
      expect(createRes.data.amt).toBe(5000);
      console.log('  ✅ Step 1: Created change');

      // 2. Update
      const updateRes = await apiRequest<{ amt: number }>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
        body: { amt: 7500 },
      });

      expect(updateRes.status).toBe(200);
      expect(updateRes.data.amt).toBe(7500);
      console.log('  ✅ Step 2: Updated change');

      // 3. Mark as history
      const markRes = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/mark-history`,
        user: testUser,
      });

      expect(markRes.status).toBe(200);
      expect(markRes.data.success).toBe(true);
      console.log('  ✅ Step 3: Marked as history');

      // 4. Restore
      const restoreRes = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes/${changeId}/restore`,
        user: testUser,
      });

      expect(restoreRes.status).toBe(200);
      expect(restoreRes.data.success).toBe(true);
      console.log('  ✅ Step 4: Restored from history');

      // 5. Delete
      const deleteRes = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
      });

      expect(deleteRes.status).toBe(200);
      expect(deleteRes.data.success).toBe(true);
      console.log('  ✅ Step 5: Deleted change');

      console.log('  ✅ Full lifecycle completed successfully');
    });
  });

  console.log('\n========================================');
  console.log('Item Event Changes Lifecycle Tests Complete');
  console.log('========================================\n');
});
