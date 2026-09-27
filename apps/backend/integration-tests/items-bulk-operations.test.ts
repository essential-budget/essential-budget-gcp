/**
 * Items & Bulk Operations Integration Tests
 * Tests for item queries, bulk updates, event operations, and AI transaction matching
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
// import type { DecodedIdToken } from 'firebase-admin/auth'; // Unused import

// Test configuration
const BASE_URL =
  process.env.API_URL ||
  `http://localhost:${process.env.TEST_PORT || process.env.PORT || 3456}`;
const USE_EMULATOR = process.env.USE_FIREBASE_EMULATOR === 'true';

// Test data storage
let testUser: { token: string; uid: string; email: string; pgUserId?: string };
let budgetId: string;
let accountId: string;
let categoryId: string;
let itemId: string;
let scheduleId: string; // Schedule ID for the first item
let secondAccountId: string;
let secondCategoryId: string;
let secondItemId: string;

// Helper function for API calls with better error handling
async function apiCall(options: {
  method: string;
  path: string;
  token?: string;
  body?: unknown;
  expectedStatus?: number;
}): Promise<{ status: number; data: unknown }> {
  const url = `${BASE_URL}${options.path}`;
  const correlationId = `test-items-${Date.now()}-${Math.random().toString(36).substring(7)}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId,
  };

  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const response = await globalThis.fetch(url, {
    method: options.method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json().catch(() => null);

  if (options.expectedStatus && response.status !== options.expectedStatus) {
    console.error(`API call failed: ${options.method} ${options.path}`);
    console.error(
      `Expected status: ${options.expectedStatus}, Got: ${response.status}`,
    );
    console.error('Response:', data);
    throw new Error(
      `Expected status ${options.expectedStatus} but got ${response.status}`,
    );
  }

  return { status: response.status, data };
}

// Create test user with Firebase emulator
async function createTestUser(
  email: string,
  password: string,
): Promise<{ token: string; uid: string; email: string }> {
  if (USE_EMULATOR) {
    const authEmulatorUrl = `http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;

    // First, try to create the user
    const signUpUrl = `http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;
    await globalThis.fetch(signUpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true,
      }),
    });

    // Then sign in to get the token
    const response = await globalThis.fetch(authEmulatorUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true,
      }),
    });

    const data = (await response.json()) as {
      idToken: string;
      localId: string;
      email: string;
    };
    return {
      token: data.idToken,
      uid: data.localId,
      email: data.email,
    };
  }

  throw new Error('Test requires Firebase emulator');
}

describe('Items & Bulk Operations Tests', () => {
  // Setup and teardown
  beforeAll(async () => {
    // Create test user
    testUser = await createTestUser('itemstest@example.com', 'TestPass123!');

    // Create initial test data
    await setupTestData();
  });

  afterAll(async () => {
    if (testUser.pgUserId) {
      // Clean up test data in reverse dependency order
      await sql`DELETE FROM flow_event_changes WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM flows WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM categories WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM accounts WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM budgets WHERE user_id = ${testUser.pgUserId}`;
      await sql`DELETE FROM users WHERE id = ${testUser.pgUserId}`;
    }
  });

  async function setupTestData() {
    // Create a budget
    const budgetResponse = await apiCall({
      method: 'POST',
      path: '/api/budgets',
      token: testUser.token,
      body: { nm: 'Phase 1 Test Budget', cur: 'USD' },
      expectedStatus: 201,
    });
    const budgetData = budgetResponse.data as { id: string; usr: string };
    budgetId = budgetData.id;
    testUser.pgUserId = budgetData.usr;

    // Create accounts
    const account1Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token: testUser.token,
      body: { nm: 'Checking Account', bal: 100000, sort: 1 },
      expectedStatus: 201,
    });
    accountId = (account1Response.data as { id: string }).id;

    const account2Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token: testUser.token,
      body: { nm: 'Savings Account', bal: 200000, sort: 2 },
      expectedStatus: 201,
    });
    secondAccountId = (account2Response.data as { id: string }).id;

    // Create categories
    const category1Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      token: testUser.token,
      body: { nm: 'Groceries', typ: 'E' },
      expectedStatus: 201,
    });
    categoryId = (category1Response.data as { id: string }).id;

    const category2Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      token: testUser.token,
      body: { nm: 'Utilities', typ: 'E' },
      expectedStatus: 201,
    });
    secondCategoryId = (category2Response.data as { id: string }).id;

    // Create items
    const item1Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      token: testUser.token,
      body: {
        nm: 'Grocery Shopping',
        act: accountId,
        cat: categoryId,
        auto: false,
        trk: true,
        sort: 1,
        sch: [
          {
            amt: 10000,
            rep: true,
            weekly: true,
            evy: 1,
            beg: new Date().toISOString(),
          },
        ],
      },
      expectedStatus: 201,
    });
    const item1Data = item1Response.data as {
      id: string;
      sch: Array<{ id: string }>;
    };
    itemId = item1Data.id;
    scheduleId = item1Data.sch[0]?.id; // Capture the schedule ID

    const item2Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      token: testUser.token,
      body: {
        nm: 'Electric Bill',
        act: secondAccountId,
        cat: secondCategoryId,
        auto: true,
        trk: false,
        sort: 2,
        sch: [
          {
            amt: 15000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date().toISOString(),
          },
        ],
      },
      expectedStatus: 201,
    });
    secondItemId = (item2Response.data as { id: string }).id;
  }

  describe('Item Query Endpoints', () => {
    it('should get items by account ID', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-account/${accountId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<{ id: string; act: string }>;
      expect(items).toBeArray();
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]).toHaveProperty('id', itemId);
      expect(items[0]).toHaveProperty('act', accountId);
    });

    it('should get items by category ID', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-category/${categoryId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<{ id: string; cat: string }>;
      expect(items).toBeArray();
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]).toHaveProperty('id', itemId);
      expect(items[0]).toHaveProperty('cat', categoryId);
    });

    it('should return empty array for non-existent account', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-account/00000000-0000-0000-0000-000000000000`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<unknown>;
      expect(items).toBeArray();
      expect(items.length).toBe(0);
    });
  });

  describe('Item Bulk Operations', () => {
    it('should reorder items', async () => {
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/reorder`,
        token: testUser.token,
        body: {
          flows: [
            { id: secondItemId, sort: 1 },
            { id: itemId, sort: 2 },
          ],
        },
        expectedStatus: 200,
      });

      const result = response.data as { success: boolean; updated: number };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('updated', 2);

      // Verify the new order
      const itemsResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemsData = itemsResponse.data as {
        flows: Array<{ id: string; sort: number }>;
      };
      const items = itemsData.flows;
      expect(items).toBeArray();
      const sortedItems = items.sort(
        (a: { sort: number }, b: { sort: number }) => a.sort - b.sort,
      );
      expect(sortedItems[0].id).toBe(secondItemId);
      expect(sortedItems[1].id).toBe(itemId);
    });

    it('should bulk update account references', async () => {
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/update-account-refs`,
        token: testUser.token,
        body: {
          oldAccountId: accountId,
          newAccountId: secondAccountId,
        },
        expectedStatus: 200,
      });

      const result = response.data as {
        success: boolean;
        updatedCount: number;
      };
      expect(result).toHaveProperty('success', true);
      expect(result.updatedCount).toBeGreaterThan(0);

      // Verify the update
      const itemResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemData = itemResponse.data as { act: string };
      expect(itemData.act).toBe(secondAccountId);
    });

    it('answers success with 0 when a valid account destination has nothing to move', async () => {
      // The test above moved every flow off accountId.
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/update-account-refs`,
        token: testUser.token,
        body: {
          oldAccountId: accountId,
          newAccountId: secondAccountId,
        },
        expectedStatus: 200,
      });

      expect(response.data).toEqual({ success: true, updatedCount: 0 });
    });

    it('refuses the same account or a missing one with 400 INVALID_REPLACEMENT_ACCOUNT', async () => {
      for (const newAccountId of [secondAccountId, crypto.randomUUID()]) {
        const response = await apiCall({
          method: 'PUT',
          path: `/api/budgets/${budgetId}/flows/update-account-refs`,
          token: testUser.token,
          body: { oldAccountId: secondAccountId, newAccountId },
          expectedStatus: 400,
        });
        expect(response.data).toHaveProperty(
          'code',
          'INVALID_REPLACEMENT_ACCOUNT',
        );
      }

      // Nothing moved.
      const itemResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });
      expect((itemResponse.data as { act: string }).act).toBe(secondAccountId);
    });

    it('should bulk update category references', async () => {
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/update-category-refs`,
        token: testUser.token,
        body: {
          oldCategoryId: categoryId,
          newCategoryId: secondCategoryId,
        },
        expectedStatus: 200,
      });

      const result2 = response.data as {
        success: boolean;
        updatedCount: number;
      };
      expect(result2).toHaveProperty('success', true);
      expect(result2.updatedCount).toBeGreaterThan(0);

      // Verify the update
      const itemResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemData = itemResponse.data as { cat: string };
      expect(itemData.cat).toBe(secondCategoryId);
    });

    it('answers success with 0 when a valid destination has nothing to move', async () => {
      // The test above moved every flow off categoryId.
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/update-category-refs`,
        token: testUser.token,
        body: {
          oldCategoryId: categoryId,
          newCategoryId: secondCategoryId,
        },
        expectedStatus: 200,
      });

      expect(response.data).toEqual({ success: true, updatedCount: 0 });
    });

    it('refuses a destination of another type with 400 INVALID_REPLACEMENT_CATEGORY', async () => {
      const incomeResponse = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        token: testUser.token,
        body: { nm: 'Refused Income', typ: 'I' },
        expectedStatus: 201,
      });
      const incomeCategoryId = (incomeResponse.data as { id: string }).id;

      try {
        const response = await apiCall({
          method: 'PUT',
          path: `/api/budgets/${budgetId}/flows/update-category-refs`,
          token: testUser.token,
          body: {
            oldCategoryId: secondCategoryId,
            newCategoryId: incomeCategoryId,
          },
          expectedStatus: 400,
        });
        expect(response.data).toHaveProperty(
          'code',
          'INVALID_REPLACEMENT_CATEGORY',
        );

        // Nothing moved.
        const itemResponse = await apiCall({
          method: 'GET',
          path: `/api/budgets/${budgetId}/flows/${itemId}`,
          token: testUser.token,
          expectedStatus: 200,
        });
        expect((itemResponse.data as { cat: string }).cat).toBe(
          secondCategoryId,
        );
      } finally {
        await apiCall({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/categories/${incomeCategoryId}`,
          token: testUser.token,
          expectedStatus: 200,
        });
      }
    });

    it('should handle bulk update with null newId (orphaning attempt)', async () => {
      // Items cannot exist without an account due to NOT NULL constraint
      // The API should handle this gracefully
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/update-account-refs`,
        token: testUser.token,
        body: {
          oldAccountId: secondAccountId,
          // newAccountId is intentionally omitted/null
        },
        expectedStatus: 400,
      });

      // The operation should fail because items must have an account
      // Zod validation returns { error: 'Invalid input', details: [...] }
      const errorResult = response.data as {
        error: string;
        details?: unknown[];
      };
      expect(errorResult).toHaveProperty('error', 'Invalid input');
      // Verify the error mentions newAccountId is missing
      expect(JSON.stringify(errorResult.details)).toContain('newAccountId');
    });
  });

  describe('Item Event Operations', () => {
    it('should bulk update item events for drag-drop', async () => {
      // First create some changes (schId is required for schedule-independent positions)
      const change1 = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        token: testUser.token,
        body: {
          itemId: itemId,
          schId: scheduleId,
          pos: 1,
          amt: 12000,
          actDt: new Date().toISOString(),
        },
        expectedStatus: 201,
      });
      expect((change1.data as { id: string }).id).toBeString();

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        token: testUser.token,
        body: {
          itemId: itemId,
          schId: scheduleId,
          pos: 2,
          amt: 13000,
          actDt: new Date().toISOString(),
        },
        expectedStatus: 201,
      });

      // Bulk update via the real client path (POST /changes/bulk). The old
      // /item-events/bulk-update and /reorder endpoints were removed: no
      // client called them, reorder was a placeholder returning fake
      // success, and bulk-update routed sort-only updates through the
      // full-overwrite upsert (nulling every unsent column).
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/events/changes/bulk`,
        token: testUser.token,
        body: {
          changes: [
            { itemId, schId: scheduleId, pos: 1, sort: 10, amt: 11000 },
            { itemId, schId: scheduleId, pos: 2, sort: 20, amt: 11500 },
          ],
        },
        expectedStatus: 201,
      });

      const bulkResult = response.data as Array<{
        id: string;
        sort: number;
        amt: number;
        pos: number;
      }>;
      expect(bulkResult).toBeArray();
      expect(bulkResult.length).toBe(2);
      // Response order matches request order (mapped by schedule|position)
      expect(bulkResult[0].pos).toBe(1);
      expect(bulkResult[0].sort).toBe(10);
      expect(bulkResult[0].amt).toBe(11000);
      expect(bulkResult[1].pos).toBe(2);
      expect(bulkResult[1].sort).toBe(20);
      expect(bulkResult[1].amt).toBe(11500);
    });

    // Regression guard for the planner reorder (#469 -> fix branch): a REAL
    // reorder always stamps payOn (and may stamp pdOn) on every change, so the
    // bulk upsert binds a non-null date into ${...}::date[]. porsager cannot
    // serialize a Date[] there, so the whole statement threw (SQLSTATE 42846)
    // -> route 500 -> the client rolled the optimistic update back -> the
    // dragged row snapped to its starting position. The drag-drop test above
    // omits payOn (all-null date[], which serializes fine) and so never caught
    // it. This test pins the date-carrying shape that production actually sends.
    it('should bulk upsert changes that carry payOn/pdOn dates (reorder shape)', async () => {
      const payOn = '2026-07-05';
      const paidOn = '2026-07-06';

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/events/changes/bulk`,
        token: testUser.token,
        body: {
          changes: [
            { itemId, schId: scheduleId, pos: 1, sort: 30, payOn },
            {
              itemId,
              schId: scheduleId,
              pos: 2,
              sort: 40,
              payOn,
              pdOn: paidOn,
            },
          ],
        },
        // Must be 201, NOT 500. Before the fix this threw on the date[] cast.
        expectedStatus: 201,
      });

      const bulkResult = response.data as Array<{
        id: string;
        pos: number;
        sort: number;
        payOn: string | null;
        pdOn: string | null;
      }>;
      expect(bulkResult).toBeArray();
      expect(bulkResult.length).toBe(2);
      // The dates round-trip to the stored calendar date (noon UTC).
      expect(bulkResult[0].pos).toBe(1);
      expect(bulkResult[0].payOn).toContain(payOn);
      expect(bulkResult[1].pos).toBe(2);
      expect(bulkResult[1].payOn).toContain(payOn);
      expect(bulkResult[1].pdOn).toContain(paidOn);
    });
  });

  describe('Atomic Operations', () => {
    it('should cascade delete a budget with all entities', async () => {
      // Create a temporary budget with entities
      const tempBudget = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Budget to Cascade Delete', cur: 'USD' },
        expectedStatus: 201,
      });

      const tempBudgetId = (tempBudget.data as { id: string }).id;

      // Add some entities
      const tempAccount = await apiCall({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/accounts`,
        token: testUser.token,
        body: { nm: 'Temp Account', bal: 0, sort: 1 },
        expectedStatus: 201,
      });

      const tempCategory = await apiCall({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/categories`,
        token: testUser.token,
        body: { nm: 'Temp Category', typ: 'E' },
        expectedStatus: 201,
      });

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/flows`,
        token: testUser.token,
        body: {
          nm: 'Temp Item',
          act: (tempAccount.data as { id: string }).id,
          cat: (tempCategory.data as { id: string }).id,
          auto: false,
          trk: false,
          sort: 1,
          sch: [],
        },
        expectedStatus: 201,
      });

      // Delete the budget (database cascade deletes all related entities)
      const response = await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const deleteResult = response.data as { message: string };
      expect(deleteResult).toHaveProperty(
        'message',
        'Budget deleted successfully',
      );

      // Verify it's gone
      const checkResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${tempBudgetId}`,
        token: testUser.token,
        expectedStatus: 403, // Should be forbidden or not found
      });

      expect(checkResponse.data).toHaveProperty('error');
    });
  });

  describe('Error Handling and Edge Cases', () => {
    it('should handle bulk update with no items gracefully', async () => {
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/reorder`,
        token: testUser.token,
        body: { flows: [] },
        expectedStatus: 200,
      });

      const result = response.data as { success: boolean; updated: number };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('updated', 0);
    });

    it('should handle non-existent item in bulk operations', async () => {
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/reorder`,
        token: testUser.token,
        body: {
          flows: [{ id: '00000000-0000-0000-0000-000000000000', sort: 1 }],
        },
        expectedStatus: 200,
      });

      // Should still succeed but update 0 items
      const result = response.data as { success: boolean; updated: number };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('updated', 0);
    });
  });
});
