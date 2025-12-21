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
  schId: string; // Schedule ID - changes are per-schedule
  pos: number;
  amt?: number;
  inHistory?: boolean;
  txs?: unknown[];
}

interface Schedule {
  id: string;
  amt: number;
}

interface ItemResponse {
  id: string;
  sch: Schedule[];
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
  let scheduleId: string; // Schedule ID for changes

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
    const itemRes = await apiRequest<ItemResponse>({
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
    // Get schedule ID from the created item (schedules have server-generated IDs)
    scheduleId = itemRes.data.sch[0].id;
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
          schId: scheduleId, // Required: schedule ID for matching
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
          schId: scheduleId,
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
        body: { itemId, schId: scheduleId, pos: 20250101, amt: 5000 },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, schId: scheduleId, pos: 20250115, amt: 7500 },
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
        body: { itemId, schId: scheduleId, pos: position, amt: 5000 },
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
          schId: scheduleId,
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
        body: { itemId, schId: scheduleId, pos: position, amt: 5000 },
      });

      // Upsert with new amount
      const response = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, schId: scheduleId, pos: position, amt: 7500 },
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
          // Missing required itemId and schId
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
        body: { itemId, schId: scheduleId, pos: 20250401, amt: 5000 },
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
          schId: scheduleId,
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
        body: { itemId, schId: scheduleId, pos: 20250501, amt: 5000 },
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
        body: { itemId, schId: scheduleId, pos: 20250601, amt: 10000 },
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
        body: { itemId, schId: scheduleId, pos: 20250701, amt: 5000 },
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
        body: { itemId, schId: scheduleId, pos: 20250801, amt: 5000 },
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
        body: { itemId, schId: scheduleId, pos: 20250901, amt: 5000 },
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
        body: { itemId, schId: scheduleId, pos: position, amt: 5000 },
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
            { itemId, schId: scheduleId, pos: 20251101, amt: 5000 },
            { itemId, schId: scheduleId, pos: 20251115, amt: 7500 },
            { itemId, schId: scheduleId, pos: 20251201, amt: 10000 },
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
            { itemId, schId: scheduleId, pos: 20251201, amt: 5000 },
            { pos: 20251215, amt: 5000 }, // Missing itemId and schId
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
          changes: [{ itemId, schId: scheduleId, pos: 20251201, amt: 5000 }],
        },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('Schedule-Independent Positions', () => {
    let multiScheduleItemId: string;
    let schedule1Id: string;
    let schedule2Id: string;

    beforeAll(async () => {
      // Create an item with TWO schedules to test schedule-independent positions
      const itemRes = await apiRequest<ItemResponse>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: testUser,
        body: {
          nm: 'Multi-Schedule Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 99,
          sch: [
            {
              amt: 5000, // $50
              rep: true,
              weekly: false,
              evy: 1,
              dts: [1], // 1st of each month
            },
            {
              amt: 10000, // $100
              rep: true,
              weekly: false,
              evy: 1,
              dts: [15], // 15th of each month
            },
          ],
        },
      });
      multiScheduleItemId = itemRes.data.id;
      schedule1Id = itemRes.data.sch[0].id;
      schedule2Id = itemRes.data.sch[1].id;
    });

    it('should create changes for different schedules with same position number', async () => {
      // Create change for schedule 1, position 1
      const change1Res = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: multiScheduleItemId,
          schId: schedule1Id,
          pos: 1, // Position 1 in schedule 1
          amt: 6000,
        },
      });

      expect(change1Res.status).toBe(201);
      expect(change1Res.data.schId).toBe(schedule1Id);

      // Create change for schedule 2, ALSO position 1 (independent positions)
      const change2Res = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: multiScheduleItemId,
          schId: schedule2Id,
          pos: 1, // Position 1 in schedule 2 (different from schedule 1's pos 1)
          amt: 12000,
        },
      });

      expect(change2Res.status).toBe(201);
      expect(change2Res.data.schId).toBe(schedule2Id);

      // Both changes should exist independently
      expect(change1Res.data.id).not.toBe(change2Res.data.id);
    });

    it('should return changes with correct schId in response', async () => {
      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${multiScheduleItemId}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.length).toBeGreaterThanOrEqual(2);

      // Find changes for each schedule
      const schedule1Changes = response.data.filter(c => c.schId === schedule1Id);
      const schedule2Changes = response.data.filter(c => c.schId === schedule2Id);

      // Both schedules should have changes
      expect(schedule1Changes.length).toBeGreaterThanOrEqual(1);
      expect(schedule2Changes.length).toBeGreaterThanOrEqual(1);
    });

    it('should update changes independently per schedule', async () => {
      // Update schedule 1's change
      const getRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${multiScheduleItemId}/changes`,
        user: testUser,
      });

      const schedule1Change = getRes.data.find(c => c.schId === schedule1Id && c.pos === 1);
      const schedule2Change = getRes.data.find(c => c.schId === schedule2Id && c.pos === 1);

      expect(schedule1Change).toBeDefined();
      expect(schedule2Change).toBeDefined();

      // Update schedule 1 change
      const updateRes = await apiRequest<ItemEventChange>({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/changes/${schedule1Change!.id}`,
        user: testUser,
        body: { amt: 7777 },
      });

      expect(updateRes.status).toBe(200);
      expect(updateRes.data.amt).toBe(7777);

      // Verify schedule 2 change is unchanged
      const verifyRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${multiScheduleItemId}/changes`,
        user: testUser,
      });

      const schedule2ChangeAfter = verifyRes.data.find(c => c.schId === schedule2Id && c.pos === 1);
      expect(schedule2ChangeAfter!.amt).toBe(12000); // Original amount
    });
  });

  describe('Full lifecycle', () => {
    it('should create -> update -> mark-history -> restore -> delete', async () => {
      // 1. Create
      const createRes = await apiRequest<{ id: string; amt: number }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: { itemId, schId: scheduleId, pos: 20260101, amt: 5000 },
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

  describe('Schedule Deletion Scenarios', () => {
    /**
     * Tests for the schedule deletion warning feature:
     * When a schedule is deleted, all its customizations (changes) should be deletable.
     * This tests the backend support for the schedule-specific change operations.
     */
    let deleteTestItemId: string;
    let deleteSchedule1Id: string;
    let deleteSchedule2Id: string;

    beforeAll(async () => {
      // Create an item with TWO schedules for deletion testing
      const itemRes = await apiRequest<ItemResponse>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: testUser,
        body: {
          nm: 'Schedule Deletion Test Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 100,
          sch: [
            {
              amt: 3000, // $30
              rep: true,
              weekly: false,
              evy: 1,
              dts: [5], // 5th of each month
            },
            {
              amt: 4000, // $40
              rep: true,
              weekly: false,
              evy: 1,
              dts: [20], // 20th of each month
            },
          ],
        },
      });
      deleteTestItemId = itemRes.data.id;
      deleteSchedule1Id = itemRes.data.sch[0].id;
      deleteSchedule2Id = itemRes.data.sch[1].id;

      // Create changes for both schedules with various customizations
      // Schedule 1: 3 changes with different attributes
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule1Id,
          pos: 20270101,
          amt: 3500,
        },
      });
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule1Id,
          pos: 20270201,
          amt: 3600,
          nm: 'Custom Name',
        },
      });
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule1Id,
          pos: 20270301,
          amt: 3700,
        },
      });

      // Schedule 2: 2 changes
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule2Id,
          pos: 20270101,
          amt: 4500,
        },
      });
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule2Id,
          pos: 20270201,
          amt: 4600,
        },
      });
    });

    it('should filter changes by schedule ID', async () => {
      // Get all changes for the item
      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${deleteTestItemId}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.length).toBeGreaterThanOrEqual(5);

      // Filter by schedule 1
      const schedule1Changes = response.data.filter(c => c.schId === deleteSchedule1Id);
      expect(schedule1Changes.length).toBe(3);

      // Filter by schedule 2
      const schedule2Changes = response.data.filter(c => c.schId === deleteSchedule2Id);
      expect(schedule2Changes.length).toBe(2);

      // Verify no overlap
      const schedule1Ids = new Set(schedule1Changes.map(c => c.id));
      const schedule2Ids = new Set(schedule2Changes.map(c => c.id));
      for (const id of schedule2Ids) {
        expect(schedule1Ids.has(id)).toBe(false);
      }
    });

    it('should delete all changes for a specific schedule while preserving others', async () => {
      // Get initial state
      const beforeRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${deleteTestItemId}/changes`,
        user: testUser,
      });

      const schedule1ChangesBefore = beforeRes.data.filter(c => c.schId === deleteSchedule1Id);
      const schedule2ChangesBefore = beforeRes.data.filter(c => c.schId === deleteSchedule2Id);

      expect(schedule1ChangesBefore.length).toBe(3);
      expect(schedule2ChangesBefore.length).toBe(2);

      // Delete all schedule 1 changes
      for (const change of schedule1ChangesBefore) {
        const deleteRes = await apiRequest<{ success: boolean }>({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/changes/${change.id}`,
          user: testUser,
        });
        expect(deleteRes.status).toBe(200);
        expect(deleteRes.data.success).toBe(true);
      }

      // Verify schedule 1 changes are gone
      const afterRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${deleteTestItemId}/changes`,
        user: testUser,
      });

      const schedule1ChangesAfter = afterRes.data.filter(c => c.schId === deleteSchedule1Id);
      const schedule2ChangesAfter = afterRes.data.filter(c => c.schId === deleteSchedule2Id);

      expect(schedule1ChangesAfter.length).toBe(0);
      expect(schedule2ChangesAfter.length).toBe(2); // Schedule 2 unchanged

      console.log('  ✅ Schedule deletion scenario: Changes for deleted schedule removed, others preserved');
    });

    it('should handle deleting schedule with transactions', async () => {
      // Create a new change with transaction for this test
      // Use txs in the POST body to create change with transactions
      const createRes = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: deleteTestItemId,
          schId: deleteSchedule2Id,
          pos: 20270401,
          amt: 4800,
          txs: [
            {
              id: `tx-schedule-delete-${Date.now()}`,
              amount: 4800,
              date: new Date('2027-04-20').toISOString(),
              description: 'Payment for test',
            },
          ],
        },
      });

      expect(createRes.status).toBe(201);
      const changeId = createRes.data.id;

      // Verify change was created with transactions
      expect(createRes.data.txs).toBeDefined();
      expect(createRes.data.txs?.length).toBe(1);

      // Delete the change (should cascade delete transactions)
      const deleteRes = await apiRequest<{ success: boolean }>({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/changes/${changeId}`,
        user: testUser,
      });

      expect(deleteRes.status).toBe(200);
      expect(deleteRes.data.success).toBe(true);

      // Verify change is gone (use budget-level endpoint which includes txs)
      const afterRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
      });

      const deletedChange = afterRes.data.find(c => c.id === changeId);
      expect(deletedChange).toBeUndefined();

      console.log('  ✅ Schedule deletion with transactions: Change and transactions deleted together');
    });
  });

  describe('Schedule Change Scenarios', () => {
    /**
     * Tests for schedule timing change scenarios:
     * When schedule timing changes, customizations should be clearable.
     */
    let changeTestItemId: string;
    let changeScheduleId: string;
    let changeIds: string[] = [];

    beforeAll(async () => {
      // Create an item with one schedule for timing change testing
      const itemRes = await apiRequest<ItemResponse>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: testUser,
        body: {
          nm: 'Schedule Change Test Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 101,
          sch: [
            {
              amt: 2000,
              rep: true,
              weekly: true,
              evy: 1,
              dys: [1], // Every Monday
            },
          ],
        },
      });
      changeTestItemId = itemRes.data.id;
      changeScheduleId = itemRes.data.sch[0].id;

      // Create multiple changes to simulate customized events
      for (let i = 1; i <= 5; i++) {
        const res = await apiRequest<ItemEventChange>({
          method: 'POST',
          path: `/api/budgets/${budgetId}/changes`,
          user: testUser,
          body: {
            itemId: changeTestItemId,
            schId: changeScheduleId,
            pos: i, // Positions 1-5
            amt: 2000 + (i * 100), // Varying amounts
          },
        });
        expect(res.status).toBe(201);
        changeIds.push(res.data.id);
      }
    });

    it('should retrieve changes count for schedule before timing change', async () => {
      const response = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${changeTestItemId}/changes`,
        user: testUser,
      });

      expect(response.status).toBe(200);
      const scheduleChanges = response.data.filter(c => c.schId === changeScheduleId);
      expect(scheduleChanges.length).toBe(5);
    });

    it('should clear all changes when schedule timing changes (simulated)', async () => {
      // This simulates what happens when the frontend detects a timing change:
      // 1. Get all changes for the schedule
      // 2. Delete all of them before applying the timing change

      // Step 1: Get changes for this schedule
      const getRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${changeTestItemId}/changes`,
        user: testUser,
      });

      const scheduleChanges = getRes.data.filter(c => c.schId === changeScheduleId);
      expect(scheduleChanges.length).toBe(5);

      // Step 2: Delete all changes for this schedule (simulating timing change clearing)
      for (const change of scheduleChanges) {
        const deleteRes = await apiRequest<{ success: boolean }>({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/changes/${change.id}`,
          user: testUser,
        });
        expect(deleteRes.status).toBe(200);
      }

      // Step 3: Verify all cleared
      const afterRes = await apiRequest<ItemEventChange[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${changeTestItemId}/changes`,
        user: testUser,
      });

      const remainingChanges = afterRes.data.filter(c => c.schId === changeScheduleId);
      expect(remainingChanges.length).toBe(0);

      console.log('  ✅ Schedule timing change: All customizations cleared');
    });

    it('should allow recreating changes after schedule timing change', async () => {
      // After clearing old changes, user should be able to create new ones
      // (This simulates the schedule now having new position numbers)

      const createRes = await apiRequest<ItemEventChange>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        user: testUser,
        body: {
          itemId: changeTestItemId,
          schId: changeScheduleId,
          pos: 1, // New position 1 after timing change
          amt: 2500,
        },
      });

      expect(createRes.status).toBe(201);
      expect(createRes.data.schId).toBe(changeScheduleId);
      expect(createRes.data.pos).toBe(1);
      expect(createRes.data.amt).toBe(2500);

      console.log('  ✅ New customizations can be created after timing change');
    });
  });

  console.log('\n========================================');
  console.log('Item Event Changes Lifecycle Tests Complete');
  console.log('========================================\n');
});
