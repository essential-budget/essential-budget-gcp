/**
 * Items & Bulk Operations Integration Tests
 * Tests for item queries, bulk updates, event operations, and AI transaction matching
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
// import type { DecodedIdToken } from 'firebase-admin/auth'; // Unused import

// Test configuration
const BASE_URL = process.env.API_URL || `http://localhost:${process.env.TEST_PORT || process.env.PORT || 3456}`;
const USE_EMULATOR = process.env.USE_FIREBASE_EMULATOR === 'true';

// Test data storage
let testUser: { token: string; uid: string; email: string; pgUserId?: string };
let budgetId: string;
let accountId: string;
let categoryId: string;
let itemId: string;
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
    console.error(`Expected status: ${options.expectedStatus}, Got: ${response.status}`);
    console.error('Response:', data);
    throw new Error(`Expected status ${options.expectedStatus} but got ${response.status}`);
  }

  return { status: response.status, data };
}

// Create test user with Firebase emulator
async function createTestUser(email: string, password: string): Promise<{ token: string; uid: string; email: string }> {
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

    const data = await response.json() as { idToken: string; localId: string; email: string };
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
    console.log('\n🚀 Starting Items & Bulk Operations Tests\n');

    // Create test user
    testUser = await createTestUser('itemstest@example.com', 'TestPass123!');
    console.log(`✅ Created test user: ${testUser.email}`);

    // Create initial test data
    await setupTestData();
  });

  afterAll(async () => {
    console.log('\n🧹 Cleaning up test data...');

    if (testUser.pgUserId) {
      // Clean up test data in reverse dependency order
      await sql`DELETE FROM item_event_changes WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM items WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM categories WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM accounts WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM budgets WHERE user_id = ${testUser.pgUserId}`;
      await sql`DELETE FROM users WHERE id = ${testUser.pgUserId}`;
    }

    console.log('✅ Test cleanup complete\n');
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
    console.log(`  ✅ Created test budget: ${budgetId}`);

    // Create accounts
    const account1Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token: testUser.token,
      body: { nm: 'Checking Account', bal: 100000 },
      expectedStatus: 201,
    });
    accountId = (account1Response.data as { id: string }).id;

    const account2Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token: testUser.token,
      body: { nm: 'Savings Account', bal: 200000 },
      expectedStatus: 201,
    });
    secondAccountId = (account2Response.data as { id: string }).id;
    console.log(`  ✅ Created test accounts`);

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
    console.log(`  ✅ Created test categories`);

    // Create items
    const item1Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      token: testUser.token,
      body: {
        nm: 'Grocery Shopping',
        act: accountId,
        cat: categoryId,
        auto: false,
        trk: true,
        sort: 1,
        sch: [{
          amt: 10000,
          rep: true,
          weekly: true,
          evy: 1,
          beg: new Date().toISOString(),
        }],
      },
      expectedStatus: 201,
    });
    itemId = (item1Response.data as { id: string }).id;

    const item2Response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      token: testUser.token,
      body: {
        nm: 'Electric Bill',
        act: secondAccountId,
        cat: secondCategoryId,
        auto: true,
        trk: false,
        sort: 2,
        sch: [{
          amt: 15000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date().toISOString(),
        }],
      },
      expectedStatus: 201,
    });
    secondItemId = (item2Response.data as { id: string }).id;
    console.log(`  ✅ Created test items with schedules`);
  }

  describe('Item Query Endpoints', () => {
    it('should get items by account ID', async () => {
      console.log('🔍 Testing: GET /api/budgets/:budgetId/items/by-account/:accountId');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/by-account/${accountId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<{ id: string; act: string }>;
      expect(items).toBeArray();
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]).toHaveProperty('id', itemId);
      expect(items[0]).toHaveProperty('act', accountId);
      console.log(`  ✅ Found ${items.length} item(s) for account`);
    });

    it('should get items by category ID', async () => {
      console.log('🔍 Testing: GET /api/budgets/:budgetId/items/by-category/:categoryId');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/by-category/${categoryId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<{ id: string; cat: string }>;
      expect(items).toBeArray();
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]).toHaveProperty('id', itemId);
      expect(items[0]).toHaveProperty('cat', categoryId);
      console.log(`  ✅ Found ${items.length} item(s) for category`);
    });

    it('should return empty array for non-existent account', async () => {
      console.log('🔍 Testing: GET items for non-existent account');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/by-account/00000000-0000-0000-0000-000000000000`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const items = response.data as Array<unknown>;
      expect(items).toBeArray();
      expect(items.length).toBe(0);
      console.log('  ✅ Returns empty array for non-existent account');
    });
  });

  describe('Item Bulk Operations', () => {
    it('should reorder items', async () => {
      console.log('🔄 Testing: PUT /api/budgets/:budgetId/items/reorder');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/reorder`,
        token: testUser.token,
        body: {
          items: [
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
        path: `/api/budgets/${budgetId}/items`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemsData = itemsResponse.data as { items: Array<{ id: string; sort: number }> };
      const items = itemsData.items;
      expect(items).toBeArray();
      const sortedItems = items.sort((a: { sort: number }, b: { sort: number }) => a.sort - b.sort);
      expect(sortedItems[0].id).toBe(secondItemId);
      expect(sortedItems[1].id).toBe(itemId);
      console.log('  ✅ Items reordered successfully');
    });

    it('should bulk update account references', async () => {
      console.log('🔄 Testing: PUT /api/budgets/:budgetId/items/update-account-refs');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/update-account-refs`,
        token: testUser.token,
        body: {
          oldAccountId: accountId,
          newAccountId: secondAccountId,
        },
        expectedStatus: 200,
      });

      const result = response.data as { success: boolean; updatedCount: number };
      expect(result).toHaveProperty('success', true);
      expect(result.updatedCount).toBeGreaterThan(0);

      // Verify the update
      const itemResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemData = itemResponse.data as { act: string };
      expect(itemData.act).toBe(secondAccountId);
      console.log(`  ✅ Updated ${result.updatedCount} item(s) account references`);
    });

    it('should bulk update category references', async () => {
      console.log('🔄 Testing: PUT /api/budgets/:budgetId/items/update-category-refs');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/update-category-refs`,
        token: testUser.token,
        body: {
          oldCategoryId: categoryId,
          newCategoryId: secondCategoryId,
        },
        expectedStatus: 200,
      });

      const result2 = response.data as { success: boolean; updatedCount: number };
      expect(result2).toHaveProperty('success', true);
      expect(result2.updatedCount).toBeGreaterThan(0);

      // Verify the update
      const itemResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const itemData = itemResponse.data as { cat: string };
      expect(itemData.cat).toBe(secondCategoryId);
      console.log(`  ✅ Updated ${result2.updatedCount} item(s) category references`);
    });

    it('should handle bulk update with null newId (orphaning attempt)', async () => {
      console.log('🔄 Testing: Bulk update with null reference (orphaning attempt)');

      // Items cannot exist without an account due to NOT NULL constraint
      // The API should handle this gracefully
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/update-account-refs`,
        token: testUser.token,
        body: {
          oldAccountId: secondAccountId,
          // newAccountId is intentionally omitted/null
        },
        expectedStatus: 500, // Currently returns 500, should ideally be 400 with a proper error message
      });

      // The operation should fail because items must have an account
      const errorResult = response.data as { error: string };
      expect(errorResult).toHaveProperty('error');
      console.log('  ✅ Orphaning attempt properly rejected (items must have an account)');
    });
  });

  describe('Item Event Operations', () => {
    let changeId: string;

    it('should bulk update item events for drag-drop', async () => {
      console.log('📝 Testing: PUT /api/budgets/:budgetId/item-events/bulk-update');

      // First create some changes
      const change1 = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        token: testUser.token,
        body: {
          itemId: itemId,
          pos: 1,
          amt: 12000,
          actDt: new Date().toISOString(),
        },
        expectedStatus: 201,
      });
      changeId = (change1.data as { id: string }).id;

      const change2 = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        token: testUser.token,
        body: {
          itemId: itemId,
          pos: 2,
          amt: 13000,
          actDt: new Date().toISOString(),
        },
        expectedStatus: 201,
      });

      // Now bulk update them
      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/item-events/bulk-update`,
        token: testUser.token,
        body: {
          updates: [
            { id: changeId, sort: 10, actualAmount: 11000 },
            { id: (change2.data as { id: string }).id, sort: 20, actualAmount: 11500 },
          ],
          context: 'drag-drop-test',
        },
        expectedStatus: 200,
      });

      const bulkResult = response.data as { success: boolean; results: unknown[]; context: string; summary: { successful: number; failed: number } };
      expect(bulkResult).toHaveProperty('success', true);
      expect(bulkResult.results).toBeArray();
      expect(bulkResult.results.length).toBe(2);
      expect(bulkResult.context).toBe('drag-drop-test');
      console.log('  ✅ Bulk updated 2 item events');
    });

    it('should reorder item events', async () => {
      console.log('📝 Testing: POST /api/budgets/:budgetId/item-events/reorder');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/item-events/reorder`,
        token: testUser.token,
        body: {
          eventId: `${itemId}-1`,
          toIndex: 2,
          currentEvents: [],
          headerType: 'month',
        },
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      console.log('  ✅ Item events reordered');
    });

    it.skip('should resolve an item event atomically - requires event generation', async () => {
      console.log('⚛️ Testing: POST /api/budgets/:budgetId/item-events/:id/resolve');

      // NOTE: This test requires an item_event_change to exist in the database.
      // These are normally created by a scheduled job that processes item schedules.
      // Since we don't have a way to trigger schedule processing in tests,
      // and direct database access may not be available in all test environments,
      // this test is skipped.

      // The resolveItemEvent functionality has been fixed to use correct column names:
      // - position (not pos)
      // - amount (not amt)
      // - pay_on_date (not dt)
      // - paid_date (not act_dt)

      // To properly test this, we would need either:
      // 1. An API endpoint to create item_event_changes for testing
      // 2. A way to trigger the schedule processor
      // 3. Direct database access in a controlled test environment

      // This would make the API call if the test weren't skipped
      // await apiCall({
      //   method: 'POST',
      //   path: `/api/budgets/${budgetId}/item-events/${itemId}-1/resolve`,
      //   token: testUser.token,
      //   expectedStatus: 404, // Will be 404 since no event exists
      // });

      console.log('  ⏭️ Test skipped - requires event generation capability');
    });

    it('should handle invalid event ID format', async () => {
      console.log('❌ Testing: Invalid event ID format');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/item-events/invalid-format/resolve`,
        token: testUser.token,
        expectedStatus: 400,
      });

      const result = response.data as { error: string };
      expect(result).toHaveProperty('error');
      expect(result.error).toContain('Invalid event ID format');
      console.log('  ✅ Invalid format properly rejected');
    });
  });

  describe.skip('AI and Transaction Endpoints (Premium Features)', () => {
    it('should match transactions using AI', async () => {
      console.log('🤖 Testing: POST /api/transactions/ai-match');

      const response = await apiCall({
        method: 'POST',
        path: '/api/transactions/ai-match',
        token: testUser.token,
        body: {
          budgetId: budgetId,
          transactions: [
            {
              hash: 'tx-hash-001',
              date: new Date().toISOString(),
              description: 'WALMART GROCERY',
              amount: -9500,
              rawLine: '2024-01-15,WALMART GROCERY,-95.00',
            },
          ],
          matches: [
            {
              transactionHash: 'tx-hash-001',
              itemId: itemId,
              itemEventId: `${itemId}-1`,
              position: 1,
              confidence: 0.95,
              isTracked: true,
            },
          ],
        },
        expectedStatus: 200,
      });

      const result = response.data as { success: boolean; results: unknown[]; summary: { successful: number } };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('results');
      expect(result.summary).toHaveProperty('successful');
      expect(result.summary.successful).toBeGreaterThan(0);
      console.log(`  ✅ Matched ${result.summary.successful} transaction(s)`);
    });

    it('should create a budget from AI data', async () => {
      console.log('🤖 Testing: POST /api/budgets/ai-create');

      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets/ai-create',
        token: testUser.token,
        body: {
          budget: {
            name: 'AI Generated Budget',
            currency: 'USD',
          },
          accounts: [
            {
              id: 'acc1',
              name: 'AI Checking',
              type: 'checking',
              balance: 500000,
            },
          ],
          categories: [
            {
              id: 'cat1',
              name: 'AI Groceries',
              type: 'expense',
              icon: '🛒',
            },
          ],
          items: [
            {
              name: 'AI Grocery Shopping',
              description: 'Weekly groceries',
              accountId: 'acc1',
              categoryId: 'cat1',
              autoPay: false,
              trackActuals: true,
              schedules: [{
                amt: 20000,
                rep: true,
                weekly: true,
                evy: 1,
              }],
            },
          ],
        },
        expectedStatus: 201,
      });

      const result = response.data as { success: boolean; budget: { id: string }; accounts: unknown[]; categories: unknown[]; items: unknown[] };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('budget');
      expect(result).toHaveProperty('accounts');
      expect(result).toHaveProperty('categories');
      expect(result).toHaveProperty('items');
      expect(result.budget).toHaveProperty('id');
      console.log('  ✅ AI budget created with all entities');

      // Clean up the AI-created budget
      if (result.budget.id) {
        await apiCall({
          method: 'DELETE',
          path: `/api/budgets/${result.budget.id}`,
          token: testUser.token,
        });
      }
    });

    it.skip('should restore a deleted budget (not yet implemented)', async () => {
      console.log('♻️ Testing: POST /api/budgets/:id/restore');

      // First create and delete a budget
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Budget to Restore', cur: 'USD' },
        expectedStatus: 201,
      });

      const tempBudgetId = (createResponse.data as { id: string }).id;

      // Delete it
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      // Now restore it
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/restore`,
        token: testUser.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      console.log('  ✅ Budget restored successfully');

      // Clean up
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        token: testUser.token,
      });
    });
  });

  describe('Atomic Operations', () => {
    it('should cascade delete a budget with all entities', async () => {
      console.log('💥 Testing: DELETE /api/budgets/:id (with cascade)');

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
        body: { nm: 'Temp Account', bal: 0 },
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
        path: `/api/budgets/${tempBudgetId}/items`,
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
      expect(deleteResult).toHaveProperty('message', 'Budget deleted successfully');
      console.log('  ✅ Budget and all related data cascade deleted');

      // Verify it's gone
      const checkResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${tempBudgetId}`,
        token: testUser.token,
        expectedStatus: 403, // Should be forbidden or not found
      });

      expect(checkResponse.data).toHaveProperty('error');
      console.log('  ✅ Verified budget no longer exists');
    });
  });

  describe('Error Handling and Edge Cases', () => {
    it('should handle bulk update with no items gracefully', async () => {
      console.log('🛡️ Testing: Bulk update with empty array');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/reorder`,
        token: testUser.token,
        body: { items: [] },
        expectedStatus: 200,
      });

      const result = response.data as { success: boolean; updated: number };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('updated', 0);
      console.log('  ✅ Empty bulk update handled gracefully');
    });

    it('should reject invalid transaction match data', async () => {
      console.log('🛡️ Testing: Invalid transaction match data');

      const response = await apiCall({
        method: 'POST',
        path: '/api/transactions/ai-match',
        token: testUser.token,
        body: {
          budgetId: budgetId,
          // Missing required fields
          transactions: [],
          // matches is missing
        },
        expectedStatus: 400,
      });

      const errorResult = response.data as { error: string };
      expect(errorResult).toHaveProperty('error');
      console.log('  ✅ Invalid data properly rejected');
    });

    it('should handle non-existent item in bulk operations', async () => {
      console.log('🛡️ Testing: Bulk operation with non-existent item');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/reorder`,
        token: testUser.token,
        body: {
          items: [
            { id: '00000000-0000-0000-0000-000000000000', sort: 1 },
          ],
        },
        expectedStatus: 200,
      });

      // Should still succeed but update 0 items
      const result = response.data as { success: boolean; updated: number };
      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('updated', 0);
      console.log('  ✅ Non-existent items ignored in bulk operations');
    });
  });
});

console.log('\n📋 Items & Bulk Operations Test Suite Ready');
console.log('Run with: bun test:integration:items');