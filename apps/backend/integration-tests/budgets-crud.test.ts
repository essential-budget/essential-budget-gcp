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
          curr: 'USD',
        },
        expectedStatus: 201,
      });

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Test Budget');
      expect(response.data).toHaveProperty('usr'); // Backend returns 'usr' not 'uid'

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
          curr: 'USD',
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
          curr: 'USD',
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

      expect(response.data.error).toBe('Access denied');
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
          tp: 'checking',
          bal: 100000, // $1000 in cents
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
      console.log('💳 Testing: Account update via PATCH');

      const response = await apiCall({
        method: 'PATCH',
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
          sch: [{
            amt: 15000, // $150
            rep: true,
            wkly: true,
            dys: [1, 4], // Monday and Thursday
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
      console.log('❌ Testing: 404 error for non-existent resource');

      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets/00000000-0000-0000-0000-000000000000',
        token: testUser1.token,
        expectedStatus: 404, // Should be 404 for valid UUID that doesn't exist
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

  // Summary
  console.log('\n' + '='.repeat(50));
  console.log('🎯 Testing complete request → auth → validation → DB → response cycle');
  console.log('='.repeat(50) + '\n');
});