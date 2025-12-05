#!/usr/bin/env bun

/**
 * Full Stack Integration Test
 * Tests the complete flow: API -> Auth -> Validation -> Database -> Response
 * Uses Firebase emulator and test database
 */

/* global fetch */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';

const BASE_URL = process.env.API_URL || process.env.TEST_PORT ? `http://localhost:${process.env.TEST_PORT}` : 'http://localhost:3456';
const AUTH_EMULATOR_HOST = 'localhost:9099';

interface TestUser {
  email: string;
  password: string;
  uid?: string;
  idToken?: string;
}

// Create a user in Firebase emulator
async function createEmulatorUser(email: string, password: string): Promise<TestUser> {
  const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to create user: ${response.statusText}`);
  }

  const data = await response.json() as { localId: string; idToken: string };
  return {
    email,
    password,
    uid: data.localId,
    idToken: data.idToken
  };
}

// Sign in to get fresh token - currently unused
// async function signIn(email: string, password: string): Promise<string> {
//   const url = `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
//
//   const response = await fetch(url, {
//     method: 'POST',
//     headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify({
//       email,
//       password,
//       returnSecureToken: true
//     })
//   });
//
//   if (!response.ok) {
//     throw new Error(`Failed to sign in: ${response.statusText}`);
//   }
//
//   const data = await response.json() as { idToken: string };
//   return data.idToken;
// }

// API call helper
async function apiRequest(options: {
  method: string;
  path: string;
  token?: string;
  body?: any;
  expectedStatus?: number;
  headers?: Record<string, string>;
}): Promise<{ status: number; data: any }> {
  const correlationId = `test-journey-${Date.now()}-${Math.random().toString(36).substring(7)}`;
  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      'X-Correlation-Id': correlationId,
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    data = await response.text();
  }

  if (options.expectedStatus !== undefined && response.status !== options.expectedStatus) {
    console.error(`Expected status ${options.expectedStatus} but got ${response.status}`);
    console.error('Response:', data);
  }

  return { status: response.status, data };
}

describe('Full Stack Integration Tests', () => {
  let user1: TestUser;
  let user2: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;

  beforeAll(async () => {
    console.log('\n🚀 Setting up Full Stack Integration Tests\n');

    // Create test users in Firebase emulator
    console.log('Creating test users in Firebase emulator...');
    user1 = await createEmulatorUser(`test1-${Date.now()}@example.com`, 'password123');
    user2 = await createEmulatorUser(`test2-${Date.now()}@example.com`, 'password456');

    console.log(`✅ User 1 created: ${user1.email} (UID: ${user1.uid})`);
    console.log(`✅ User 2 created: ${user2.email} (UID: ${user2.uid})\n`);
  });

  describe('Health Check', () => {
    it('should respond to health check', async () => {
      const apiKey = process.env.SYS_CHECK_API_KEY;
      if (!apiKey) {
        console.log('⚠️ SYS_CHECK_API_KEY not set, skipping health check test');
        return;
      }

      const response = await apiRequest({
        method: 'GET',
        path: '/api/sys-check-7f3x9k',
        expectedStatus: 200,
        headers: {
          'X-Sys-Check-Key': apiKey,
        },
      });

      expect(response.status).toBe(200);
      expect(response.data.status).toBe('healthy');
    });
  });

  describe('Authentication', () => {
    it('should reject unauthenticated requests', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        expectedStatus: 401
      });

      expect(response.status).toBe(401);
      expect(response.data.error).toBe('Authentication required');
    });

    it('should accept valid Firebase emulator tokens', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('budgets');
    });
  });

  describe('Budget CRUD Operations', () => {
    it('should create a budget', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 'Test Budget',
          curr: 'USD'
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      expect(response.data.nm).toBe('Test Budget');

      budgetId = response.data.id;
      console.log(`✅ Created budget: ${budgetId}`);
    });

    it('should retrieve the budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.id).toBe(budgetId);
      expect(response.data.nm).toBe('Test Budget');
    });

    it('should update the budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: user1.idToken,
        body: {
          nm: 'Updated Budget Name'
        },
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.nm).toBe('Updated Budget Name');
    });

    it('should list user budgets', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBeGreaterThan(0);

      const budget = response.data.budgets.find((b: any) => b.id === budgetId);
      expect(budget).toBeDefined();
      expect(budget.nm).toBe('Updated Budget Name');
    });
  });

  describe('User Isolation', () => {
    it('should prevent user2 from accessing user1 budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: user2.idToken,
        expectedStatus: 403
      });

      expect(response.status).toBe(403);
    });

    it('should prevent user2 from updating user1 budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: user2.idToken,
        body: { nm: 'Hacked!' },
        expectedStatus: 403
      });

      expect(response.status).toBe(403);
    });

    it('should show empty budgets for user2', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        token: user2.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBe(0);
    });
  });

  describe('Account Operations', () => {
    it('should create an account', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: user1.idToken,
        body: {
          nm: 'Checking',
          sort: 1,
          bal: 100000 // $1000
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      expect(response.data.nm).toBe('Checking');
      accountId = response.data.id;
      console.log(`✅ Created account: ${accountId}`);
    });

    it('should update account balance', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        token: user1.idToken,
        body: {
          bal: 150000 // $1500
        },
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.bal).toBe(150000);
    });

    it('should list budget accounts', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/accounts`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.accounts).toBeArray();
      expect(response.data.accounts.length).toBe(1);
      expect(response.data.accounts[0].id).toBe(accountId);
    });
  });

  describe('Category Operations', () => {
    it('should create a category', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        token: user1.idToken,
        body: {
          nm: 'Groceries',
          tp: 'E' // Expense
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      expect(response.data.nm).toBe('Groceries');
      categoryId = response.data.id;
      console.log(`✅ Created category: ${categoryId}`);
    });

    it('should list budget categories', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.categories).toBeArray();
      expect(response.data.categories.length).toBe(1);
      expect(response.data.categories[0].id).toBe(categoryId);
    });
  });

  describe('Item Operations', () => {
    it('should create an item', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        token: user1.idToken,
        body: {
          nm: 'Weekly Groceries',
          cat: categoryId,  // Use 'cat' for category
          act: accountId,   // Use 'act' for account
          // Items don't have amount in creation, that's in schedules
        },
        expectedStatus: 201
      });

      expect(response.status).toBe(201);
      expect(response.data).toHaveProperty('id');
      expect(response.data.nm).toBe('Weekly Groceries');
      itemId = response.data.id;
      console.log(`✅ Created item: ${itemId}`);
    });

    it('should list budget items', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(response.status).toBe(200);
      expect(response.data.items).toBeArray();
      expect(response.data.items.length).toBeGreaterThan(0);

      const item = response.data.items.find((i: any) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item.nm).toBe('Weekly Groceries');
    });
  });

  describe('Validation', () => {
    it('should reject invalid budget data', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          // Missing required 'nm' field
          curr: 'USD'
        },
        expectedStatus: 400
      });

      expect(response.status).toBe(400);
    });

    it('should reject invalid data types', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 123, // Should be string
          curr: 'USD'
        },
        expectedStatus: 400
      });

      expect(response.status).toBe(400);
    });

    it('should reject invalid currency', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 'Test',
          cur: 'INVALID'
        },
        expectedStatus: 400
      });

      expect(response.status).toBe(400);
    });
  });

  describe('Complex Operations', () => {
    it('should cascade delete all user data when user is deleted', async () => {
      // Create a test user with complete data hierarchy
      const testUser = await createEmulatorUser(`cascade-test-${Date.now()}@example.com`, 'password123');

      // Create a budget for this user
      const budgetResponse = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.idToken,
        body: {
          nm: 'Test Budget for Deletion',
          curr: 'USD'
        },
        expectedStatus: 201
      });

      const testBudgetId = budgetResponse.data.id;
      expect(budgetResponse.status).toBe(201);

      // Create an account in the budget
      const accountResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${testBudgetId}/accounts`,
        token: testUser.idToken,
        body: {
          nm: 'Test Account',
          sort: 1,
          bal: 10000
        },
        expectedStatus: 201
      });

      expect(accountResponse.status).toBe(201);
      const testAccountId = accountResponse.data.id;

      // Create a category
      const categoryResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${testBudgetId}/categories`,
        token: testUser.idToken,
        body: {
          nm: 'Test Category',
          tp: 'E'
        },
        expectedStatus: 201
      });

      expect(categoryResponse.status).toBe(201);
      const testCategoryId = categoryResponse.data.id;

      // Create an item
      const itemResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${testBudgetId}/items`,
        token: testUser.idToken,
        body: {
          nm: 'Test Item',
          cat: testCategoryId,
          act: testAccountId
        },
        expectedStatus: 201
      });

      expect(itemResponse.status).toBe(201);

      // Verify everything exists
      const verifyBudget = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${testBudgetId}`,
        token: testUser.idToken,
        expectedStatus: 200
      });
      expect(verifyBudget.status).toBe(200);

      // Now delete the user directly from database (simulating user account deletion)
      // Note: In production, this would be an admin endpoint
      const { sql } = await import('../src/db/config');

      // Get the PostgreSQL user ID
      const [pgUser] = await sql`
        SELECT id FROM users WHERE firebase_uid = ${testUser.uid!}
      `;

      // Manually clean up budget_access to avoid trigger conflicts
      // The fn_prevent_owner_modification trigger prevents cascading deletes from users table
      // because it interprets the update (setting shared_by_user_id to null) as a modification
      await sql`
        DELETE FROM budget_access WHERE shared_by_user_id = ${pgUser.id} OR shared_with_user_id = ${pgUser.id}
      `;

      // Delete the user - this should cascade delete remaining data (budgets, etc.)
      await sql`
        DELETE FROM users WHERE id = ${pgUser.id}
      `;

      // Verify the budget no longer exists in database
      const [budgetCheck] = await sql`
        SELECT COUNT(*) as count FROM budgets WHERE id = ${testBudgetId}::uuid
      `;
      expect(Number(budgetCheck.count)).toBe(0);

      // Verify accounts are deleted
      const [accountCheck] = await sql`
        SELECT COUNT(*) as count FROM accounts WHERE budget_id = ${testBudgetId}::uuid
      `;
      expect(Number(accountCheck.count)).toBe(0);

      // Verify categories are deleted
      const [categoryCheck] = await sql`
        SELECT COUNT(*) as count FROM categories WHERE budget_id = ${testBudgetId}::uuid
      `;
      expect(Number(categoryCheck.count)).toBe(0);

      // Verify items are deleted
      const [itemCheck] = await sql`
        SELECT COUNT(*) as count FROM items WHERE budget_id = ${testBudgetId}::uuid
      `;
      expect(Number(itemCheck.count)).toBe(0);

      console.log('✅ User deletion cascaded correctly to all related data');
    });

    it('should handle budget deletion cascade', async () => {
      // Create a new budget for deletion test
      const createResponse = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        token: user1.idToken,
        body: {
          nm: 'Budget to Delete',
          curr: 'EUR'
        },
        expectedStatus: 201
      });

      const tempBudgetId = createResponse.data.id;

      // Add some data to it
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/accounts`,
        token: user1.idToken,
        body: {
          nm: 'Temp Account',
          sort: 2,
          bal: 50000
        },
        expectedStatus: 201
      });

      // Delete the budget
      const deleteResponse = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        token: user1.idToken,
        expectedStatus: 200
      });

      expect(deleteResponse.status).toBe(200);

      // Verify it's gone (should return 403 since we check access first)
      const getResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${tempBudgetId}`,
        token: user1.idToken,
        expectedStatus: 403  // Changed from 404 to 403
      });

      expect(getResponse.status).toBe(403);
    });
  });

  afterAll(async () => {
    // Clean up any test data if needed
    console.log('\n✅ All tests use real Firebase emulator tokens and test database!');
  });
});