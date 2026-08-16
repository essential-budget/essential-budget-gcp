#!/usr/bin/env bun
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

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import {
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';

const BASE_URL =
  process.env.API_URL ||
  (process.env.TEST_PORT
    ? `http://localhost:${process.env.TEST_PORT}`
    : 'http://localhost:3456');

// Helper to generate correlation ID for each test
function generateTestCorrelationId(testName?: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);
  const prefix = testName
    ? testName.replace(/\s+/g, '-').toLowerCase()
    : 'test';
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
      console.log(
        `Expected status ${options.expectedStatus}, but got ${response.status}. Response:`,
        data,
      );
    }
    expect(response.status).toBe(options.expectedStatus);
  }

  return {
    status: response.status,
    data,
    correlationId: responseCorrelationId || correlationId,
  };
}

describe('Real API Integration Tests', () => {
  let testUser1: TestUser;
  let testUser2: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;
  let scheduleId: string;

  beforeAll(async () => {
    // Clean up any leftover test users from previous runs
    // This prevents duplicate user issues (same email, different firebase_uid)
    await db.cleanupTestUsers();

    // Create test users with real Firebase Auth tokens
    testUser1 = await createTestUser({
      email: 'test-user-1@test.com',
      displayName: 'Test User 1',
    });

    testUser2 = await createTestUser({
      email: 'test-user-2@test.com',
      displayName: 'Test User 2',
    });

    // Set usernames for test users (required before sharing budgets)
    // This also creates the users in PostgreSQL via the login call
    await setUsernameForTestUser(testUser1);
    await setUsernameForTestUser(testUser2);

    // Grant premium to test users (required for sharing and public budget features)
    // IMPORTANT: Must be done AFTER setUsernameForTestUser which creates PostgreSQL users
    await db.grantPremiumByFirebaseUid(testUser1.uid);
    await db.grantPremiumByFirebaseUid(testUser2.uid);
  });

  afterAll(async () => {
    // Close database connection used for test setup
    await db.close();
    // Clean up test users
    if (testUser1 && testUser2) {
      await cleanupTestUsers([testUser1, testUser2]);
    }
  });

  // Clear budget creation log before each test to avoid hitting monthly limits
  beforeEach(async () => {
    if (testUser1) await db.clearBudgetCreationLog(testUser1.uid);
    if (testUser2) await db.clearBudgetCreationLog(testUser2.uid);
  });

  describe('Authentication Tests', () => {
    it('should reject requests without authentication', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        expectedStatus: 401,
      });

      expect(response.data.error).toBe('Authentication required');
    });

    it('should reject invalid tokens', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: 'invalid-token-12345',
        expectedStatus: 401,
      });

      expect(response.data.error).toBe('Invalid authentication');
    });

    it('should accept valid Firebase emulator tokens', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('budgets');
      expect(Array.isArray(response.data.budgets)).toBe(true);
    });
  });

  describe('Budget CRUD Operations', () => {
    it('should create a budget through API', async () => {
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
    });

    it('should retrieve budget through API', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('id', budgetId);
      expect(response.data).toHaveProperty('nm', 'Test Budget');
    });

    it('should update budget through API', async () => {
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
    });

    it('bumps the version exactly once per update (fn_update_budget after migration 141)', async () => {
      // fn_update_budget lost its is_integrated_ai parameter in migration 141
      // and was recreated. Migration 040's rule must survive the rewrite: the
      // fn_increment_version trigger owns updated_at, so one PATCH is one
      // version step, and a no-op update does not step it at all.
      const before = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });
      const startVersion = before.data.ver as number;

      const renamed = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        body: { nm: 'Version Step Budget' },
        expectedStatus: 200,
      });
      expect(renamed.data.ver).toBe(startVersion + 1);

      const unchanged = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
        body: { nm: 'Version Step Budget' },
        expectedStatus: 200,
      });
      expect(unchanged.data.ver).toBe(startVersion + 1);
    });

    it('should list user budgets through API', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets',
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data.budgets).toBeArray();
      expect(response.data.budgets.length).toBeGreaterThan(0);
      expect(response.data.budgets[0]).toHaveProperty('id', budgetId);
    });
  });

  describe('Zod Validation Tests', () => {
    it('should reject invalid budget creation data', async () => {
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
    });

    it('should reject invalid data types', async () => {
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
    });
  });

  describe('User Isolation Tests', () => {
    it('should prevent user2 from accessing user1 budget', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toBe('Forbidden - Requires view permission');
    });

    it('should prevent user2 from updating user1 budget', async () => {
      const response = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        token: testUser2.token,
        body: { nm: 'Hacked!' },
        expectedStatus: 403,
      });

      expect(response.data.error).toBeDefined();
    });

    it('should show different budgets for different users', async () => {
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
    });
  });

  describe('Account Operations', () => {
    it('should create account through API', async () => {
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
    });

    it('should update account balance through API', async () => {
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
    });
  });

  describe('Category Operations', () => {
    it('should create category through API', async () => {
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
    });
  });

  describe('Item Operations', () => {
    it('should create item with schedule through API', async () => {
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
        path: `/api/budgets/${budgetId}/flows`,
        token: testUser1.token,
        body: {
          nm: 'Weekly Groceries',
          cat: categoryId, // Use the valid category ID
          act: accountId, // Backend expects 'act' not 'accId'
          auto: false, // Required field
          sort: 1, // Required field
          sch: [
            {
              amt: 15000, // $150
              rep: true,
              weekly: true,
              dys: [2, 5], // Monday (2) and Thursday (5) - 1=Sunday
            },
          ],
        },
        expectedStatus: 201,
      });

      expect(response.data).toHaveProperty('id');
      expect(response.data).toHaveProperty('nm', 'Weekly Groceries');
      expect(response.data).toHaveProperty('sch');
      expect(response.data.sch[0]).toHaveProperty('amt', 15000);
      expect(response.data.sch[0]).toHaveProperty('id');

      itemId = response.data.id;
      scheduleId = response.data.sch[0].id;
    });

    it('should list items through API', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('flows');
      expect(response.data.flows).toBeArray();
      expect(response.data.flows.length).toBeGreaterThan(0);
    });

    it('should return a composed budget bootstrap payload through API', async () => {
      const changeResponse = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/changes`,
        token: testUser1.token,
        body: {
          itemId,
          schId: scheduleId,
          pos: 1,
          amt: 12000,
        },
        expectedStatus: 201,
      });

      expect(changeResponse.data).toHaveProperty('itemId', itemId);

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/bootstrap?include=permission&include=accounts&include=categories&include=flows&include=changes`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('budget.id', budgetId);
      expect(response.data).toHaveProperty('permission', 'owner');
      expect(response.data).toHaveProperty('accounts');
      expect(response.data).toHaveProperty('categories');
      expect(response.data).toHaveProperty('flows');
      expect(response.data).toHaveProperty('changes');
      expect(response.data.accounts.length).toBeGreaterThan(0);
      expect(response.data.categories.length).toBeGreaterThan(0);
      expect(response.data.flows.some((item: any) => item.id === itemId)).toBe(
        true,
      );
      expect(
        response.data.changes.some(
          (change: any) => change.itemId === itemId && change.pos === 1,
        ),
      ).toBe(true);
    });
  });

  describe('Budget Bootstrap Endpoint', () => {
    // Dedicated budget lets us mutate access type (shared/public) without
    // disturbing the primary budget used by earlier CRUD tests.
    let bootstrapBudgetId: string;
    let bootstrapAccountId: string;
    let bootstrapCategoryId: string;
    let bootstrapItemId: string;

    beforeAll(async () => {
      const budget = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: { nm: 'Bootstrap Endpoint Budget', cur: 'USD' },
        expectedStatus: 201,
      });
      bootstrapBudgetId = budget.data.id;

      const checking = await apiCall({
        method: 'POST',
        path: `/api/budgets/${bootstrapBudgetId}/accounts`,
        token: testUser1.token,
        body: { nm: 'Main Checking', bal: 100000, sort: 1, typ: 'checking' },
        expectedStatus: 201,
      });
      bootstrapAccountId = checking.data.id;

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${bootstrapBudgetId}/accounts`,
        token: testUser1.token,
        body: { nm: 'Secret Savings', bal: 500000, sort: 2, typ: 'savings' },
        expectedStatus: 201,
      });

      const category = await apiCall({
        method: 'POST',
        path: `/api/budgets/${bootstrapBudgetId}/categories`,
        token: testUser1.token,
        body: { nm: 'Groceries', tp: 'E' },
        expectedStatus: 201,
      });
      bootstrapCategoryId = category.data.id;

      const item = await apiCall({
        method: 'POST',
        path: `/api/budgets/${bootstrapBudgetId}/flows`,
        token: testUser1.token,
        body: {
          nm: 'Weekly Groceries',
          cat: bootstrapCategoryId,
          act: bootstrapAccountId,
          auto: false,
          sort: 1,
          // bnk is the bank-matching hint the public-budget path must strip.
          bnk: 'SAFEWAY #1234',
          sch: [{ amt: 15000, rep: true, weekly: true, dys: [2, 5] }],
        },
        expectedStatus: 201,
      });
      bootstrapItemId = item.data.id;
    });

    it('returns only the requested include keys when narrowed', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${bootstrapBudgetId}/bootstrap?include=permission`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('budget.id', bootstrapBudgetId);
      expect(response.data).toHaveProperty('permission', 'owner');
      expect(response.data.accounts).toBeUndefined();
      expect(response.data.categories).toBeUndefined();
      expect(response.data.flows).toBeUndefined();
      expect(response.data.changes).toBeUndefined();
    });

    it('returns only accounts when accounts is the sole include', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${bootstrapBudgetId}/bootstrap?include=accounts`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data.accounts).toBeArray();
      expect(response.data.accounts.length).toBeGreaterThan(0);
      expect(response.data.permission).toBeUndefined();
      expect(response.data.flows).toBeUndefined();
    });

    it('rejects an unknown include key with 400', async () => {
      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${bootstrapBudgetId}/bootstrap?include=secrets`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toBe('Invalid bootstrap include');
      expect(response.data.include).toBe('secrets');
    });

    it('returns view permission and full data for a shared viewer', async () => {
      // Share with user2 as viewer; user2 accepts the invite so access is active.
      // Schema enum is ['view','edit','owner'] — 'view' is the view-only role.
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${bootstrapBudgetId}/share`,
        token: testUser1.token,
        body: { email: testUser2.email, permission: 'view' },
        expectedStatus: 201,
      });
      await acceptBudgetInvite(testUser2, bootstrapBudgetId);

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${bootstrapBudgetId}/bootstrap?include=permission&include=accounts&include=categories&include=flows`,
        token: testUser2.token,
        expectedStatus: 200,
      });

      expect(response.data.permission).toBe('view');
      expect(response.data.accounts.length).toBeGreaterThan(0);
      // Shared viewers use the direct-access read path, so account names are
      // NOT masked (only public-budget viewers without direct access see masks).
      expect(
        response.data.accounts.some((a: any) => a.nm === 'Main Checking'),
      ).toBe(true);
      expect(
        response.data.flows.some((i: any) => i.id === bootstrapItemId),
      ).toBe(true);
    });

    it('rejects bootstrap for a user with no access', async () => {
      // Create a fresh private budget user2 has never been granted access to.
      const privateBudget = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: { nm: 'Private No-Access Budget', cur: 'USD' },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'GET',
        path: `/api/budgets/${privateBudget.data.id}/bootstrap`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toBeDefined();
    });

    describe('public-budget masking', () => {
      let publicBootstrapBudgetId: string;
      let publicItemId: string;

      beforeAll(async () => {
        // Separate budget with no non-owner shares, so make-public is allowed.
        const budget = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Public Bootstrap Budget', cur: 'USD' },
          expectedStatus: 201,
        });
        publicBootstrapBudgetId = budget.data.id;

        const account = await apiCall({
          method: 'POST',
          path: `/api/budgets/${publicBootstrapBudgetId}/accounts`,
          token: testUser1.token,
          body: {
            nm: 'Personal Checking',
            bal: 25000,
            sort: 1,
            typ: 'checking',
          },
          expectedStatus: 201,
        });

        const category = await apiCall({
          method: 'POST',
          path: `/api/budgets/${publicBootstrapBudgetId}/categories`,
          token: testUser1.token,
          body: { nm: 'Food', tp: 'E' },
          expectedStatus: 201,
        });

        const item = await apiCall({
          method: 'POST',
          path: `/api/budgets/${publicBootstrapBudgetId}/flows`,
          token: testUser1.token,
          body: {
            nm: 'Coffee',
            cat: category.data.id,
            act: account.data.id,
            auto: false,
            sort: 1,
            bnk: 'STARBUCKS #99',
            sch: [{ amt: 500, rep: true, weekly: true, dys: [2] }],
          },
          expectedStatus: 201,
        });
        publicItemId = item.data.id;

        await apiCall({
          method: 'POST',
          path: `/api/budgets/${publicBootstrapBudgetId}/make-public`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        // Non-owner viewers gain access to a public budget via
        // public_budget_users, which is populated by POST /add-public. Without
        // this step, requireBudgetAccess('view') rejects with 403 — the
        // intentional design for public budgets (users must opt in).
        await apiCall({
          method: 'POST',
          path: `/api/budgets/${publicBootstrapBudgetId}/add-public`,
          token: testUser2.token,
          expectedStatus: 200,
        });
      });

      it('strips bnk and masks account names for a non-owner public viewer', async () => {
        const response = await apiCall({
          method: 'GET',
          path: `/api/budgets/${publicBootstrapBudgetId}/bootstrap?include=permission&include=accounts&include=flows`,
          token: testUser2.token,
          expectedStatus: 200,
        });

        expect(response.data.accounts).toBeArray();
        const account = response.data.accounts.find(
          (a: any) => a.typ === 'checking',
        );
        expect(account).toBeDefined();
        // Public viewers without direct access see generic, type-based names.
        expect(account.nm).not.toBe('Personal Checking');
        expect(account.nm.toLowerCase()).toContain('checking');

        expect(response.data.flows).toBeArray();
        const item = response.data.flows.find(
          (i: any) => i.id === publicItemId,
        );
        expect(item).toBeDefined();
        // bnk is a legal-compliance strip: it must not reach any non-owner.
        expect(item).not.toHaveProperty('bnk');
      });

      it('strips bnk for the owner of a public budget but does NOT mask account names', async () => {
        // Account-name masking is a privacy rule for users accessing the
        // budget via public_budget_users (subscribers without budget_access).
        // Owners and editors with direct budget_access need real DB names so
        // they can manage accounts — the masked label is a derived display
        // string, not an editable identifier. See
        // docs/production-incidents/2026-05-02-public-budget-masking-blocks-owner-edits.md.
        //
        // The bnk strip stays for everyone, including the owner: it removes
        // bank-statement merchant info that's a legal-compliance concern on
        // any view of a public budget.
        const response = await apiCall({
          method: 'GET',
          path: `/api/budgets/${publicBootstrapBudgetId}/bootstrap?include=accounts&include=flows`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        const account = response.data.accounts.find(
          (a: any) => a.typ === 'checking',
        );
        expect(account).toBeDefined();
        // Owner sees the real DB name — no mask applied via direct access.
        expect(account.nm).toBe('Personal Checking');

        const item = response.data.flows.find(
          (i: any) => i.id === publicItemId,
        );
        expect(item).toBeDefined();
        // bnk remains stripped on any public-budget view, including the owner's.
        expect(item).not.toHaveProperty('bnk');
      });
    });
  });

  describe('Error Handling Tests', () => {
    it('should return 404 for non-existent budget', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets/00000000-0000-0000-0000-000000000000',
        token: testUser1.token,
        expectedStatus: 403, // Returns 403 (Forbidden) - doesn't leak budget existence info
      });

      expect(response.data.error).toBeDefined();
    });

    it('should return 400 for invalid UUID format', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/budgets/invalid-uuid-format',
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toBe('Invalid budget ID format');
    });

    it('should handle malformed JSON', async () => {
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
    });
  });

  describe('SQL Injection Tests', () => {
    it('should safely handle SQL injection attempts', async () => {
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
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      expect(response.data.message).toContain('public');
    });

    it('should reject duplicate make public request', async () => {
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.error).toContain('already public');
    });

    it('should make a public budget private', async () => {
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      expect(response.data.message).toContain('private');

      // Verify access_type is set correctly (acc = 1 for private)
      const budgetResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${publicBudgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(budgetResponse.data.acc).toBe(1); // 1 = Private
    });

    it('should be idempotent for make private request', async () => {
      // Calling make-private on already private budget should succeed (idempotent)
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
    });

    it('should make a budget shared', async () => {
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-shared`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
      expect(response.data.message).toContain('enabled');

      // Verify access_type is set correctly (acc = 2 for shared)
      const budgetResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${publicBudgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(budgetResponse.data.acc).toBe(2); // 2 = Shared
    });

    it('should return budget to private from shared', async () => {
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-private`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(response.data).toHaveProperty('success', true);
    });

    // =========================================================================
    // LEGAL COMPLIANCE TESTS (2025-12-23)
    // Shared budgets cannot be made public (legal compliance).
    // Data entered by shared users could be published without their consent.
    // =========================================================================

    it('should block making shared budget public (legal compliance)', async () => {
      // Share budget with user2 as editor
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        token: testUser1.token,
        body: {
          email: testUser2.email,
          permission: 'edit',
        },
        expectedStatus: 201,
      });

      // Accept the invite (required for share to be active)
      await acceptBudgetInvite(testUser2, sharedBudgetId);

      // Get share count to verify share exists
      const beforeShares = await apiCall({
        method: 'GET',
        path: `/api/budgets/${sharedBudgetId}/shares`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      const shareCountBefore = beforeShares.data.length;
      expect(shareCountBefore).toBeGreaterThanOrEqual(2); // At least owner + editor

      // Try to make budget public - should be BLOCKED due to non-owner shares
      const makePublicResponse = await apiCall({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(makePublicResponse.data.code).toBe('SHARED_BUDGET_RESTRICTION');
      expect(makePublicResponse.data.error).toContain(
        'Shared budgets cannot be made public',
      );
    });

    it('should prevent non-owner from making budget public', async () => {
      // Create a fresh unshared budget for this test
      const freshBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: { nm: 'Non-Owner Public Test Budget', cur: 'USD' },
        expectedStatus: 201,
      });
      const freshBudgetId = freshBudgetResponse.data.id;

      // Share with user2 as editor
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${freshBudgetId}/share`,
        token: testUser1.token,
        body: { email: testUser2.email, permission: 'edit' },
        expectedStatus: 201,
      });
      await acceptBudgetInvite(testUser2, freshBudgetId);

      // User2 has edit permission but is not an owner - cannot make public
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${freshBudgetId}/make-public`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toContain('owner');
    });

    it('should prevent non-owner from making budget private', async () => {
      // Create a fresh unshared budget and make it public
      const freshBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: { nm: 'Non-Owner Private Test Budget', cur: 'USD' },
        expectedStatus: 201,
      });
      const freshBudgetId = freshBudgetResponse.data.id;

      // Make it public as owner (no shares, so this is allowed)
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${freshBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // User2 is not an owner of this budget - cannot make private
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${freshBudgetId}/make-private`,
        token: testUser2.token,
        expectedStatus: 403,
      });

      expect(response.data.error).toContain('owner');
    });

    it('should block making budget with multiple owners public (legal compliance)', async () => {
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
        expectedStatus: 201,
      });

      // User2 must explicitly accept the share invite
      await acceptBudgetInvite(testUser2, multiOwnerBudgetId);

      // Try to make public - should be BLOCKED because multiple owners = shared
      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${multiOwnerBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 400,
      });

      expect(response.data.code).toBe('SHARED_BUDGET_RESTRICTION');
    });

    // =========================================================================
    // SHARING BLOCKED ON PUBLIC BUDGETS (Legal Compliance)
    // =========================================================================

    it('should reject sharing a public budget (legal compliance)', async () => {
      // Create a new budget and make it public
      const newBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Public No Share Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      const publicNoShareBudgetId = newBudgetResponse.data.id;

      // Make it public
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicNoShareBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Try to share with user2 - should fail
      const shareResponse = await apiCall({
        method: 'POST',
        path: `/api/budgets/${publicNoShareBudgetId}/share`,
        token: testUser1.token,
        body: {
          email: testUser2.email,
          permission: 'edit',
        },
        expectedStatus: 403, // Forbidden - public budgets cannot have direct shares
      });

      expect(shareResponse.data.error).toContain('public');
      expect(shareResponse.data.code).toBe('PUBLIC_BUDGET_NO_SHARING');
    });

    it('should reject updating permission on a public budget (legal compliance)', async () => {
      // Create a new unshared budget and make it public
      const newBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Public Permission Test Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      const permTestBudgetId = newBudgetResponse.data.id;

      // Make it public (no shares, so this is allowed)
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${permTestBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Try to update permission on a non-existent user - should fail because budget is public
      // Using a random UUID to test the public budget restriction
      const updateResponse = await apiCall({
        method: 'PATCH',
        path: `/api/budgets/${permTestBudgetId}/share/00000000-0000-0000-0000-000000000000`,
        token: testUser1.token,
        body: {
          permission: 'edit',
        },
        expectedStatus: 403, // Forbidden - public budgets cannot have permission updates
      });

      expect(updateResponse.data.error).toContain('public');
      expect(updateResponse.data.code).toBe('PUBLIC_BUDGET_NO_SHARING');
    });

    // =========================================================================
    // PLAID DATA RESTRICTION (Legal Compliance)
    // Budgets with Plaid-imported data cannot be made public
    // =========================================================================

    it('should reject making a budget with Plaid data public (legal compliance)', async () => {
      // Create a new budget
      const newBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Plaid Test Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      const plaidBudgetId = newBudgetResponse.data.id;

      // Set plaid_data_present = true via direct database access
      // (This simulates what happens when Plaid data is imported)
      await db.setPlaidDataPresent(plaidBudgetId, true);

      // Try to make budget public - should fail due to Plaid data restriction
      const makePublicResponse = await apiCall({
        method: 'POST',
        path: `/api/budgets/${plaidBudgetId}/make-public`,
        token: testUser1.token,
        expectedStatus: 400, // Bad request - Plaid data restriction
      });

      expect(makePublicResponse.data.error).toContain('Plaid');

      // Clean up: reset the flag so the budget can be deleted normally
      await db.setPlaidDataPresent(plaidBudgetId, false);
    });

    it('should include plaid flag in budget response when plaid_data_present is true', async () => {
      // Create a new budget
      const newBudgetResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: {
          nm: 'Plaid Flag Test Budget',
          cur: 'USD',
        },
        expectedStatus: 201,
      });

      const plaidFlagBudgetId = newBudgetResponse.data.id;

      // Initially should not have plaid flag
      let budgetResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${plaidFlagBudgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(budgetResponse.data.plaid).toBeUndefined();

      // Set plaid_data_present = true
      await db.setPlaidDataPresent(plaidFlagBudgetId, true);

      // Now should have plaid flag
      budgetResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${plaidFlagBudgetId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      expect(budgetResponse.data.plaid).toBe(true);

      // Clean up
      await db.setPlaidDataPresent(plaidFlagBudgetId, false);
    });
  });

  describe('Budget Lifecycle Operations', () => {
    let lifecycleBudgetId: string;
    let lifecycleAccountId: string;
    let lifecycleCategoryId: string;

    beforeAll(async () => {
      // Create a budget with some data for lifecycle tests
      const budgetRes = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser1.token,
        body: { nm: 'Lifecycle Test Budget', cur: 'USD' },
        expectedStatus: 201,
      });
      lifecycleBudgetId = budgetRes.data.id;

      // Add account
      const accountRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${lifecycleBudgetId}/accounts`,
        token: testUser1.token,
        body: { nm: 'Lifecycle Account', bal: 50000, sort: 1 },
        expectedStatus: 201,
      });
      lifecycleAccountId = accountRes.data.id;

      // Add category
      const categoryRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${lifecycleBudgetId}/categories`,
        token: testUser1.token,
        body: { nm: 'Lifecycle Category', typ: 'E', sort: 1 },
        expectedStatus: 201,
      });
      lifecycleCategoryId = categoryRes.data.id;

      // Add item
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${lifecycleBudgetId}/flows`,
        token: testUser1.token,
        body: {
          nm: 'Lifecycle Item',
          cat: lifecycleCategoryId,
          act: lifecycleAccountId,
          auto: false,
          sort: 1,
        },
        expectedStatus: 201,
      });
    });

    describe('POST /api/budgets/:id/restore', () => {
      it('should require edit permission', async () => {
        const response = await apiCall({
          method: 'POST',
          path: `/api/budgets/${lifecycleBudgetId}/restore`,
          token: testUser2.token,
          expectedStatus: 403,
        });

        expect(response.data.error).toBeDefined();
      });

      it('should return 403/404 for non-existent budget', async () => {
        const response = await apiCall({
          method: 'POST',
          path: '/api/budgets/00000000-0000-0000-0000-000000000000/restore',
          token: testUser1.token,
        });

        // API returns 403 to not leak budget existence
        expect([403, 404]).toContain(response.status);
      });
    });

    describe('DELETE /api/budgets/:id/cascade', () => {
      it('should permanently delete budget and all children', async () => {
        // Create a new budget for cascade delete test
        const budgetRes = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Cascade Delete Budget' },
          expectedStatus: 201,
        });
        const cascadeBudgetId = budgetRes.data.id;

        // Add some data
        const accountRes = await apiCall({
          method: 'POST',
          path: `/api/budgets/${cascadeBudgetId}/accounts`,
          token: testUser1.token,
          body: { nm: 'Cascade Account', bal: 1000, sort: 1 },
          expectedStatus: 201,
        });

        const categoryRes = await apiCall({
          method: 'POST',
          path: `/api/budgets/${cascadeBudgetId}/categories`,
          token: testUser1.token,
          body: { nm: 'Cascade Category', typ: 'E' },
          expectedStatus: 201,
        });

        await apiCall({
          method: 'POST',
          path: `/api/budgets/${cascadeBudgetId}/flows`,
          token: testUser1.token,
          body: {
            nm: 'Cascade Item',
            cat: categoryRes.data.id,
            act: accountRes.data.id,
            auto: false,
            sort: 1,
          },
          expectedStatus: 201,
        });

        // Cascade delete
        const deleteRes = await apiCall({
          method: 'DELETE',
          path: `/api/budgets/${cascadeBudgetId}/cascade`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        expect(deleteRes.data.success).toBe(true);

        // Verify budget is gone
        const getRes = await apiCall({
          method: 'GET',
          path: `/api/budgets/${cascadeBudgetId}`,
          token: testUser1.token,
        });

        expect([403, 404]).toContain(getRes.status);
      });

      it('should require owner permission', async () => {
        // Share lifecycle budget with testUser2 as editor
        await apiCall({
          method: 'POST',
          path: `/api/budgets/${lifecycleBudgetId}/share`,
          token: testUser1.token,
          body: { email: testUser2.email, permission: 'edit' },
          expectedStatus: 201,
        });

        // Accept the invite (required for share to be active)
        await acceptBudgetInvite(testUser2, lifecycleBudgetId);

        // Editor should not be able to cascade delete
        const response = await apiCall({
          method: 'DELETE',
          path: `/api/budgets/${lifecycleBudgetId}/cascade`,
          token: testUser2.token,
          expectedStatus: 403,
        });

        expect(response.data.error).toContain('owner');
      });
    });

    describe('POST /api/budgets/reorder', () => {
      it('should reorder budgets for user', async () => {
        // Create a couple more budgets
        const budget2 = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Reorder Budget 2' },
          expectedStatus: 201,
        });

        const response = await apiCall({
          method: 'POST',
          path: '/api/budgets/reorder',
          token: testUser1.token,
          body: {
            budgetId: budget2.data.id,
            newPosition: 0,
          },
          expectedStatus: 200,
        });

        expect(response.data.message).toBeDefined();
      });

      it('should validate input parameters', async () => {
        const response = await apiCall({
          method: 'POST',
          path: '/api/budgets/reorder',
          token: testUser1.token,
          body: {
            // Missing required fields
          },
          expectedStatus: 400,
        });

        expect(response.data.error).toBeDefined();
      });

      it('should only affect user-owned/shared budgets', async () => {
        // Try to reorder testUser2's budget
        const user2Budget = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser2.token,
          body: { nm: 'User2 Reorder Budget' },
          expectedStatus: 201,
        });

        const response = await apiCall({
          method: 'POST',
          path: '/api/budgets/reorder',
          token: testUser1.token,
          body: {
            budgetId: user2Budget.data.id,
            newPosition: 0,
          },
          expectedStatus: 403,
        });

        expect(response.data.error).toBeDefined();
      });
    });

    describe('GET /api/budgets/:id/owner-count', () => {
      it('should return 1 for sole owner', async () => {
        // Create a budget with single owner
        const budget = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Sole Owner Budget' },
          expectedStatus: 201,
        });

        const response = await apiCall({
          method: 'GET',
          path: `/api/budgets/${budget.data.id}/owner-count`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        expect(response.data.ownerCount).toBe(1);
      });

      it('should return count of accepted owners', async () => {
        // Create budget and add another owner
        const budget = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Multi Owner Count Budget' },
          expectedStatus: 201,
        });

        // Share as owner
        await apiCall({
          method: 'POST',
          path: `/api/budgets/${budget.data.id}/share`,
          token: testUser1.token,
          body: { email: testUser2.email, permission: 'owner' },
          expectedStatus: 201,
        });

        // testUser2 accepts the invite
        await acceptBudgetInvite(testUser2, budget.data.id);

        const response = await apiCall({
          method: 'GET',
          path: `/api/budgets/${budget.data.id}/owner-count`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        expect(response.data.ownerCount).toBe(2);
      });

      it('should not count viewers/editors as owners', async () => {
        // Create budget and share as editor
        const budget = await apiCall({
          method: 'POST',
          path: '/api/budgets',
          token: testUser1.token,
          body: { nm: 'Editor Not Owner Budget' },
          expectedStatus: 201,
        });

        await apiCall({
          method: 'POST',
          path: `/api/budgets/${budget.data.id}/share`,
          token: testUser1.token,
          body: { email: testUser2.email, permission: 'edit' },
          expectedStatus: 201,
        });

        // Accept the invite (required for share to be active)
        await acceptBudgetInvite(testUser2, budget.data.id);

        const response = await apiCall({
          method: 'GET',
          path: `/api/budgets/${budget.data.id}/owner-count`,
          token: testUser1.token,
          expectedStatus: 200,
        });

        // Should still be 1 (only testUser1 is owner)
        expect(response.data.ownerCount).toBe(1);
      });
    });
  });

  // Summary
});
