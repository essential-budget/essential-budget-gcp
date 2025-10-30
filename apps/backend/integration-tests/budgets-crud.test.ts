#!/usr/bin/env bun
/* global fetch */
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * REAL API Integration Test Suite
 *
 * This test ACTUALLY tests the full stack:
 * - HTTP requests to API endpoints
 * - Firebase Auth with emulator tokens
 * - Zod validation
 * - Middleware execution
 * - Repository pattern
 * - Database operations
 * - Response formatting
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers, type TestUser } from './utils/test-auth';

const BASE_URL = process.env.API_URL || process.env.TEST_PORT ? `http://localhost:${process.env.TEST_PORT}` : 'http://localhost:3456';

// Helper to generate correlation ID for each test
function generateTestCorrelationId(testName?: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);
  const prefix = testName ? testName.replace(/\s+/g, '-').toLowerCase() : 'test';
  return `${prefix}-${timestamp}-${random}`;
}

// Helper to make REAL API requests
async function apiCall(options: {
  method: string;
  path: string;
  body?: any;
  token?: string;
  expectedStatus?: number;
  correlationId?: string;
}): Promise<{ status: number; data: any; correlationId?: string }> {
  const correlationId = options.correlationId || generateTestCorrelationId();

  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      'X-Correlation-Id': correlationId,
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data;
  const contentType = response.headers.get('content-type');
  if (contentType?.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  // Get the correlation ID from response headers
  const responseCorrelationId = response.headers.get('x-correlation-id');

  // If we expect a specific status, verify it
  if (options.expectedStatus !== undefined) {
    if (response.status !== options.expectedStatus) {
      console.log(`Expected status ${options.expectedStatus}, but got ${response.status}. Response:`, data);
    }
    expect(response.status).toBe(options.expectedStatus);
  }

  return { status: response.status, data, correlationId: responseCorrelationId || correlationId };
}

describe('Real API Integration Tests', () => {
  let testUser1: TestUser;
  let testUser2: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  // let itemId: string; // Currently unused

  beforeAll(async () => {
    console.log('\n🚀 Starting REAL API Integration Tests\n');
    console.log('📝 Creating test users with Firebase Auth...');

    // Create test users with real Firebase Auth tokens
    testUser1 = await createTestUser({
      email: 'test-user-1@test.com',
      displayName: 'Test User 1'
    });

    testUser2 = await createTestUser({
      email: 'test-user-2@test.com',
      displayName: 'Test User 2'
    });

    console.log(`✅ Test user 1: ${testUser1.email}`);
    console.log(`✅ Test user 2: ${testUser2.email}\n`);
  });

  afterAll(async () => {
    // Clean up test users
    if (testUser1 && testUser2) {
      await cleanupTestUsers([testUser1, testUser2]);
    }
    console.log('\n✅ Tests complete');
  });

  describe('Authentication Tests', () => {
    it('should reject requests without authentication', async () => {
      console.log('🔒 Testing: Unauthenticated request rejection');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        expectedStatus: 401,
      });

      expect(response.data.error).toBe('Authentication required');
      console.log('  ✅ Unauthenticated request properly rejected');
    });

    it('should reject invalid tokens', async () => {
      console.log('🔒 Testing: Invalid token rejection');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: 'invalid-token-12345',
        expectedStatus: 401,
      });

      expect(response.data.error).toBe('Invalid authentication');
      console.log('  ✅ Invalid token properly rejected');
    });

    it('should accept valid Firebase emulator tokens', async () => {
      console.log('🔒 Testing: Valid token acceptance');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('budgets');
      expect(Array.isArray(response.data.budgets)).toBe(true);
      console.log('  ✅ Valid token accepted');
    });
  });

  describe('Budget CRUD Operations', () => {
    it('should create a budget through API', async () => {
      console.log('📊 Testing: Budget creation via POST /api/budgets');

      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Test Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Test Budget');
      // Note: 'usr' field removed - ownership is now tracked in budget_access table

      budgetId = response.data.id;
      console.log(`  ✅ Budget created with ID: ${budgetId}`);
    });

    it('should retrieve budget through API', async () => {
      console.log('📊 Testing: Budget retrieval via GET /api/budgets/:id');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('id', budgetId);
      expect(response.data).toHaveProperty('nm', 'Test Budget');
      console.log('  ✅ Budget retrieved successfully');
    });

    it('should update budget through API', async () => {
      console.log('📊 Testing: Budget update via PATCH /api/budgets/:id');

      const response = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        body: {
          nm: 'Updated Budget Name',
        },
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('nm', 'Updated Budget Name');
      console.log('  ✅ Budget updated successfully');
    });

    it('should list user budgets through API', async () => {
      console.log('📊 Testing: Budget listing via GET /api/budgets');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBeGreaterThan(0);
      expect(response.data.budgets[0]).toHaveProperty('id', budgetId);
      console.log(`  ✅ Listed ${response.data.budgets.length} budget(s)`);
    });
  });

  describe('Zod Validation Tests', () => {
    it('should reject invalid budget creation data', async () => {
      console.log('🛡️ Testing: Zod validation for invalid budget data');

      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          // Missing required 'nm' field
          cur: 'USD',
        },
        expectedStatus: 400,
      });

      expect(response.data.error).toBe('Invalid input');
      console.log('  ✅ Invalid data properly rejected by Zod');
    });

    it('should reject invalid data types', async () => {
      console.log('🛡️ Testing: Zod validation for wrong data types');

      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 123, // Should be string
          cur: 'USD',
        },
        expectedStatus: 400,
      });

      expect(response.data.error).toBeDefined();
      console.log('  ✅ Wrong data types properly rejected');
    });
  });

  describe('User Isolation Tests', () => {
    it('should prevent user2 from accessing user1 budget', async () => {
      console.log('🔐 Testing: User isolation - unauthorized access');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toBe('Forbidden - Requires view permission');
      console.log('  ✅ User2 cannot access User1\'s budget');
    });

    it('should prevent user2 from updating user1 budget', async () => {
      console.log('🔐 Testing: User isolation - unauthorized update');

      const response = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: testUser2.token,
        body: { nm: 'Hacked!' },
        expectedStatus: 403,
      });

      expect(response.data.error).toBeDefined();
      console.log('  ✅ User2 cannot update User1\'s budget');
    });

    it('should show different budgets for different users', async () => {
      console.log('🔐 Testing: User isolation - separate data');

      // Create budget for user2
      await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser2.token,
        body: { nm: 'User2 Budget' },
        expectedStatus: 201,
      });

      // Get user1 budgets
      const user1Budgets = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Get user2 budgets
      const user2Budgets = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser2.token,
        expectedStatus: 200,
      });

      // Verify no overlap
      const user1Ids = user1Budgets.data.budgets.map((b: any) => b.id);
      const user2Ids = user2Budgets.data.budgets.map((b: any) => b.id);

      const overlap = user1Ids.filter((id: string) => user2Ids.includes(id));
      expect(overlap.length).toBe(0);

      console.log('  ✅ Users have completely separate budgets');
    });
  });

  describe('Account Operations', () => {
    it('should create account through API', async () => {
      console.log('💳 Testing: Account creation via POST /api/budgets/:id/accounts');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser1.token,
        body: {
          nm: 'Checking Account',
          bal: 100000, // $1000 in cents
          sort: 1, // Required field
        },
        expectedStatus: 201,
      });

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Checking Account');
      expect(response.data).toHaveProperty('bal', 100000);

      accountId = response.data.id;
      console.log(`  ✅ Account created with balance: $1000`);
    });

    it('should update account balance through API', async () => {
      console.log('💳 Testing: Account update via PUT');

      const response = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        token: testUser1.token,
        body: {
          bal: 150000, // $1500
        },
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('bal', 150000);
      console.log('  ✅ Account balance updated to $1500');
    });
  });

  describe('Category Operations', () => {
    it('should create category through API', async () => {
      console.log('🏷️ Testing: Category creation via POST');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        token: testUser1.token,
        body: {
          nm: 'Groceries',
          tp: 'E', // Expense
        },
        expectedStatus: 201,
      });

      // Debug: log the response if it's not a 201
      if (response.status !== 201) {
        console.log('Category creation failed:', response.data);
      }

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Groceries');
      expect(response.data).toHaveProperty('typ', 'E'); // Backend returns 'typ' not 'tp'

      categoryId = response.data.id;
      console.log('  ✅ Category created');
    });
  });

  describe('Item Operations', () => {
    it('should create item with schedule through API', async () => {
      console.log('📅 Testing: Item creation with schedule via POST');

      // First create a category if we don't have one
      if (!categoryId) {
        const catResponse = await apiCall({
          method: 'POST',
          path: `/api/budgets/${budgetId}/categories`,
          token: testUser1.token,
          body: {
            nm: 'Test Category',
            tp: 'E',
          },
        });
        categoryId = catResponse.data.id;
      }

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        token: testUser1.token,
        body: {
          nm: 'Weekly Groceries',
          cat: categoryId, // Use the valid category ID
          act: accountId, // Backend expects 'act' not 'accId'
          auto: false, // Required field
          sort: 1, // Required field
          sch: [{
            amt: 15000, // $150
            rep: true,
            weekly: true,
            dys: [2, 5], // Monday (2) and Thursday (5) - 1=Sunday
          }],
        },
        expectedStatus: 201,
      });

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Weekly Groceries');
      expect(response.data).toHaveProperty('sch');
      expect(response.data.sch[0]).toHaveProperty('amt', 15000);

      // itemId = response.data.id; // Store if needed later
      console.log('  ✅ Item created with weekly schedule');
    });

    it('should list items through API', async () => {
      console.log('📅 Testing: Item listing via GET');

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('items');
      expect(response.data.items).toBeArray();
      expect(response.data.items.length).toBeGreaterThan(0);
      console.log(`  ✅ Listed ${response.data.items.length} item(s)`);
    });
  });

  describe('Error Handling Tests', () => {
    it('should return 404 for non-existent budget', async () => {
      console.log('❌ Testing: 403/404 error for non-existent resource');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets/00000000-0000-0000-0000-000000000000',
        token: testUser1.token,
        expectedStatus: 403, // Returns 403 (Forbidden) - doesn't leak budget existence info
      });

      expect(response.data.error).toBeDefined();
      console.log('  ✅ Proper error for non-existent resource');
    });

    it('should return 400 for invalid UUID format', async () => {
      console.log('🔍 Testing: Invalid UUID format handling');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets/invalid-uuid-format',
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toBe('Invalid budget ID format');
      console.log('  ✅ Proper error for invalid UUID');
    });

    it('should handle malformed JSON', async () => {
      console.log('❌ Testing: Malformed JSON handling');

      const response = await fetch(`${BASE_URL}/api/budgets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Correlation-Id': generateTestCorrelationId('malformed-json'),
          Authorization: `Bearer ${testUser1.token}`,
        },
        body: '{ invalid json }', // Malformed JSON
      });

      expect(response.status).toBe(400);
      console.log('  ✅ Malformed JSON properly rejected');
    });
  });

  describe('SQL Injection Tests', () => {
    it('should safely handle SQL injection attempts', async () => {
      console.log('🛡️ Testing: SQL injection prevention');

      const maliciousName = "'; DROP TABLE budgets; --";

      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: maliciousName,
        },
        expectedStatus: 201,
      });

      // Should create budget with the malicious string as literal name
      expect(response.data).toHaveProperty('nm', maliciousName);

      // Verify tables still exist
      const listResponse = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(listResponse.data.budgets).toBeArray();
      console.log('  ✅ SQL injection attempt safely handled');
    });
  });

  describe('Public Budget Operations', () => {
    let publicBudgetId: string;
    let sharedBudgetId: string;

    beforeAll(async () => {
      // Create a budget for public tests
      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Public Test Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });
      publicBudgetId = response.data.id;

      // Create another budget for sharing tests
      const sharedResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Shared Public Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });
      sharedBudgetId = sharedResponse.data.id;
    });

    it('should make a budget public', async () => {
      console.log('📢 Testing: Making budget public');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      expect(response.data.message).toContain('public');
      console.log('  ✅ Budget made public successfully');
    });

    it('should reject duplicate make public request', async () => {
      console.log('📢 Testing: Duplicate make public rejection');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toContain('already public');
      console.log('  ✅ Duplicate make public properly rejected');
    });

    it('should make a public budget private', async () => {
      console.log('🔒 Testing: Making public budget private');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      expect(response.data.message).toContain('private');
      console.log('  ✅ Budget made private successfully');
    });

    it('should reject duplicate make private request', async () => {
      console.log('🔒 Testing: Duplicate make private rejection');

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toContain('already private');
      console.log('  ✅ Duplicate make private properly rejected');
    });

    it('should preserve shares when making budget public', async () => {
      console.log('📢 Testing: Share preservation when making public');

      // Share budget with user2 as editor
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        token: testUser1.token,
        body: {
          email: testUser2.email,
          permission: 'edit',
        },
        expectedStatus: 200,
      });

      // Get share count before making public
      const beforeShares = await apiCall({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/shares`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      const shareCountBefore = beforeShares.data.length;
      expect(shareCountBefore).toBeGreaterThan(0);

      // Make budget public
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Get share count after making public
      const afterShares = await apiCall({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/shares`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      const shareCountAfter = afterShares.data.length;
      expect(shareCountAfter).toBe(shareCountBefore);

      console.log(`  ✅ Shares preserved: ${shareCountBefore} before, ${shareCountAfter} after`);
    });

    it('should allow editor to retain edit access after making public', async () => {
      console.log('✏️ Testing: Editor retains access when budget is public');

      // Verify user2 can still edit (has edit permission)
      const response = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${sharedBudgetId}`,
        token: testUser2.token,
        body: {
          nm: 'Edited While Public',
        },
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('nm', 'Edited While Public');
      console.log('  ✅ Editor can still edit public budget');
    });

    it('should preserve shares when making public budget private', async () => {
      console.log('🔒 Testing: Share preservation when making private');

      // Get share count before making private
      const beforeShares = await apiCall({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/shares`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      const shareCountBefore = beforeShares.data.length;

      // Make budget private
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Get share count after making private
      const afterShares = await apiCall({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/shares`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      const shareCountAfter = afterShares.data.length;
      expect(shareCountAfter).toBe(shareCountBefore);

      console.log(`  ✅ Shares preserved: ${shareCountBefore} before, ${shareCountAfter} after`);
    });

    it('should prevent non-owner from making budget public', async () => {
      console.log('🔒 Testing: Non-owner cannot make budget public');

      // User2 has edit permission but is not an owner
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-public`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toContain('owner');
      console.log('  ✅ Non-owner properly blocked from making budget public');
    });

    it('should prevent non-owner from making budget private', async () => {
      console.log('🔒 Testing: Non-owner cannot make budget private');

      // First make the budget public as owner
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // User2 tries to make it private
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-private`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toContain('owner');
      console.log('  ✅ Non-owner properly blocked from making budget private');
    });

    it('should allow budget with multiple owners to be made public', async () => {
      console.log('👥 Testing: Multiple owners can make budget public');

      // Create a new budget
      const newBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Multi-Owner Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      const multiOwnerBudgetId = newBudgetResponse.data.id;

      // Share with user2 as owner
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${multiOwnerBudgetId}/share`,
        token: testUser1.token,
        body: {
          email: testUser2.email,
          permission: 'owner',
        },
        expectedStatus: 200,
      });

      // User2 accepts the share by accessing the budget
      await apiCall({
        method: 'GET',
        path: `/api/budgets/${multiOwnerBudgetId}`,
        token: testUser2.token,
        expectedStatus: 200,
      });

      // Now either owner should be able to make it public
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${multiOwnerBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      console.log('  ✅ Budget with multiple owners can be made public');
    });
  });

  // Summary
  console.log('\n' + '='.repeat(50));
  console.log('🎯 Testing complete request → auth → validation → DB → response cycle');
  console.log('='.repeat(50) + '\n');
});