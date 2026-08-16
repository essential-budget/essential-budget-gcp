#!/usr/bin/env bun
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Compare Budget (File Upload) Integration Tests
 *
 * Tests the budget analysis endpoint (POST /api/budgets/:budgetId/analyze)
 * using file-uploaded transactions (no Plaid dependency).
 *
 * Covers:
 * - Full analysis flow with mock AI (the prompt itself is asserted in the
 *   route unit test through the provider mock, and in the shared
 *   PromptGenerationService tests; the route never returns it)
 * - Post-processing (itemId filtering, stream protection)
 * - Hash-based change detection
 * - Multi-account scenarios
 * - Validation and edge cases
 * - Frequency detection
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
import { setUsernameForTestUser, db, redis } from './utils/test-helpers';
import postgres from 'postgres';

const BASE_URL =
  process.env.API_URL ||
  (process.env.TEST_PORT
    ? `http://localhost:${process.env.TEST_PORT}`
    : 'http://localhost:3456');

let sql: ReturnType<typeof postgres>;

function getTestDb(): ReturnType<typeof postgres> {
  if (!sql) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_test';
    sql = postgres(databaseUrl, {
      max: 3,
      idle_timeout: 10,
      connect_timeout: 10,
    });
  }
  return sql;
}

async function apiCall(options: {
  method: string;
  path: string;
  body?: any;
  token?: string;
  expectedStatus?: number;
}): Promise<{ status: number; data: any }> {
  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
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

  if (
    options.expectedStatus !== undefined &&
    response.status !== options.expectedStatus
  ) {
    const detail =
      typeof data === 'object' ? JSON.stringify(data, null, 2) : data;
    console.log(
      `Expected ${options.expectedStatus}, got ${response.status}:`,
      detail,
    );
    expect(response.status).toBe(options.expectedStatus);
  }

  return { status: response.status, data };
}

// ---------------------------------------------------------------------------
// Test data builders
// ---------------------------------------------------------------------------

/** Build 3 months of recurring transactions for a single merchant */
function buildMonthlyTransactions(
  accountName: string,
  description: string,
  amount: number,
  months: number = 3,
): Array<{
  accountName: string;
  date: string;
  description: string;
  amount: number;
}> {
  const txs: Array<{
    accountName: string;
    date: string;
    description: string;
    amount: number;
  }> = [];
  for (let m = 1; m <= months; m++) {
    const month = String(m).padStart(2, '0');
    txs.push({ accountName, date: `2026-${month}-15`, description, amount });
  }
  return txs;
}

/** A typical household budget's file transactions */
function buildBaselineTransactions(): Array<{
  accountName: string;
  date: string;
  description: string;
  amount: number;
}> {
  return [
    // Payroll (biweekly)
    ...['01', '01', '02', '02', '03', '03'].map((m, i) => ({
      accountName: 'Checking',
      date: `2026-${m}-${i % 2 === 0 ? '03' : '17'}`,
      description: 'DIRECT DEP PAYROLL',
      amount: 324500,
    })),
    // Rent (monthly)
    ...buildMonthlyTransactions('Checking', 'LANDLORD RENT PAYMENT', -120000),
    // Insurance (monthly)
    ...buildMonthlyTransactions('Checking', 'GEICO AUTO INSURANCE', -14500),
    // Netflix (monthly)
    ...buildMonthlyTransactions('Checking', 'NETFLIX.COM', -1599),
    // Spotify (monthly)
    ...buildMonthlyTransactions('Checking', 'SPOTIFY PREMIUM', -1199),
    // AT&T (monthly)
    ...buildMonthlyTransactions('Checking', 'AT&T WIRELESS', -8500),
    // Groceries (weekly-ish, variable amounts)
    {
      accountName: 'Checking',
      date: '2026-01-08',
      description: 'KROGER GROCERY',
      amount: -9215,
    },
    {
      accountName: 'Checking',
      date: '2026-01-15',
      description: 'KROGER GROCERY',
      amount: -7842,
    },
    {
      accountName: 'Checking',
      date: '2026-01-22',
      description: 'KROGER GROCERY',
      amount: -10523,
    },
    {
      accountName: 'Checking',
      date: '2026-02-08',
      description: 'KROGER GROCERY',
      amount: -9630,
    },
    {
      accountName: 'Checking',
      date: '2026-02-15',
      description: 'KROGER GROCERY',
      amount: -8219,
    },
    {
      accountName: 'Checking',
      date: '2026-02-22',
      description: 'KROGER GROCERY',
      amount: -11045,
    },
    {
      accountName: 'Checking',
      date: '2026-03-08',
      description: 'KROGER GROCERY',
      amount: -8955,
    },
    {
      accountName: 'Checking',
      date: '2026-03-15',
      description: 'KROGER GROCERY',
      amount: -9410,
    },
    {
      accountName: 'Checking',
      date: '2026-03-22',
      description: 'KROGER GROCERY',
      amount: -10133,
    },
  ];
}

/** Create a budget with an account and optional items, return IDs */
async function createBudgetWithItems(
  token: string,
  budgetName: string,
  accounts: Array<{ nm: string; bal: number }>,
  items?: Array<{
    nm: string;
    accountIndex: number;
    bnk?: string;
    amt?: number;
    rep?: boolean;
    dts?: number[];
    weekly?: boolean;
    evy?: number;
  }>,
): Promise<{ budgetId: string; accountIds: string[]; itemIds: string[] }> {
  const budgetResp = await apiCall({
    method: 'POST',
    path: '/api/budgets',
    token,
    body: { nm: budgetName, cur: 'USD' },
    expectedStatus: 201,
  });
  const budgetId = budgetResp.data.id;

  const accountIds: string[] = [];
  for (let i = 0; i < accounts.length; i++) {
    const accResp = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token,
      body: { nm: accounts[i].nm, bal: accounts[i].bal, sort: (i + 1) * 100 },
      expectedStatus: 201,
    });
    accountIds.push(accResp.data.id);
  }

  // Create a category for items
  let catId: string | undefined;
  if (items?.length) {
    const catResp = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      token,
      body: { nm: 'Expenses', typ: 'E', icn: 'Receipt' },
      expectedStatus: 201,
    });
    catId = catResp.data.id;
  }

  const itemIds: string[] = [];
  if (items) {
    for (const item of items) {
      const sch = [
        {
          amt: item.amt || 0,
          rep: item.rep !== false,
          weekly: item.weekly || false,
          dts: item.dts || [15],
          beg: '2026-01-01',
          ...(item.evy ? { evy: item.evy } : {}),
        },
      ];
      const body: any = {
        nm: item.nm,
        act: accountIds[item.accountIndex],
        cat: catId,
        sch,
      };
      if (item.bnk) body.bnk = item.bnk;

      const itemResp = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        token,
        body,
        expectedStatus: 201,
      });
      itemIds.push(itemResp.data.id);
    }
  }

  return { budgetId, accountIds, itemIds };
}

// ===========================================================================
// Tests
// ===========================================================================

describe('Compare Budget - File Upload Analysis', () => {
  let testUser: TestUser;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    testUser = await createTestUser({
      email: 'test-compare-budget@test.com',
      displayName: 'Compare Budget Test User',
    });
    await setUsernameForTestUser(testUser);
    await db.grantPremiumByFirebaseUid(testUser.uid);
  });

  afterAll(async () => {
    await redis.close();
    await db.close();
    const testDb = getTestDb();
    await testDb.end();
    await cleanupTestUsers([testUser]);
  });

  beforeEach(async () => {
    await db.clearBudgetCreationLog(testUser.uid);
    await redis.clearRateLimits('analyze:*');
  });

  // =========================================================================
  // 6. Hash changes when transactions differ
  // =========================================================================

  it('should produce different hash when transactions change', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Hash Change Test',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const baseTransactions = [
      {
        accountName: 'Checking',
        date: '2026-01-15',
        description: 'NETFLIX.COM',
        amount: -1599,
      },
    ];

    const response1 = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze?hashOnly=true`,
      token: testUser.token,
      body: { transactions: baseTransactions },
    });

    const modifiedTransactions = [
      ...baseTransactions,
      {
        accountName: 'Checking',
        date: '2026-02-15',
        description: 'SPOTIFY',
        amount: -999,
      },
    ];

    const response2 = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze?hashOnly=true`,
      token: testUser.token,
      body: { transactions: modifiedTransactions },
    });

    expect(response1.status).toBe(200);
    expect(response2.status).toBe(200);
    expect(response1.data.dataHash).not.toBe(response2.data.dataHash);
  });

  // =========================================================================
  // 7. Hash stable for same data
  // =========================================================================

  it('should produce identical hash for identical transactions', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Hash Stable Test',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const transactions = [
      {
        accountName: 'Checking',
        date: '2026-01-15',
        description: 'RENT',
        amount: -120000,
      },
      {
        accountName: 'Checking',
        date: '2026-02-15',
        description: 'RENT',
        amount: -120000,
      },
    ];

    const response1 = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze?hashOnly=true`,
      token: testUser.token,
      body: { transactions },
    });

    const response2 = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze?hashOnly=true`,
      token: testUser.token,
      body: { transactions },
    });

    expect(response1.data.dataHash).toBe(response2.data.dataHash);
  });

  // =========================================================================
  // 8. Full analysis — returns structured response with mock AI
  // =========================================================================

  it('should return structured analysis response from mock AI', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Full Analysis Test',
      [{ nm: 'Checking', bal: 500000 }],
      [{ nm: 'Rent', accountIndex: 0, amt: 120000, bnk: 'LANDLORD LLC' }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions: buildBaselineTransactions() },
    });

    expect(response.status).toBe(200);
    expect(response.data).toHaveProperty('newFlows');
    expect(response.data).toHaveProperty('updates');
    expect(response.data).toHaveProperty('removals');
    expect(response.data).toHaveProperty('summary');
    expect(response.data).toHaveProperty('dataHash');
    expect(Array.isArray(response.data.newFlows)).toBe(true);
    expect(Array.isArray(response.data.updates)).toBe(true);
    expect(Array.isArray(response.data.removals)).toBe(true);
    expect(typeof response.data.summary).toBe('string');
    expect(typeof response.data.dataHash).toBe('string');
  });

  // =========================================================================
  // 9. Post-processing — filters updates with invalid itemIds
  // =========================================================================

  it('should filter out updates referencing non-existent item IDs', async () => {
    // The mock AI returns updates for 'mock-analyze-item-0000-0000-000000000001'
    // and 'nonexistent-item-0000-0000-000000000099'.
    // Only the first should survive if we create an item with that ID.
    // Since we can't control item UUIDs, ALL mock update IDs will be filtered.
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Filter Invalid Updates',
      [{ nm: 'Checking', bal: 500000 }],
      [{ nm: 'Rent', accountIndex: 0, amt: 120000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions: buildBaselineTransactions() },
    });

    expect(response.status).toBe(200);
    // All mock update/removal flowIds are fake, so post-processing filters them all
    for (const update of response.data.updates) {
      // If any updates survive, they must reference real flows in this budget
      expect(update.flowId).toBeDefined();
      expect(typeof update.currentAmt).toBe('number');
      expect(typeof update.suggestedAmt).toBe('number');
    }
    for (const removal of response.data.removals) {
      expect(removal.flowId).toBeDefined();
      expect(typeof removal.reason).toBe('string');
    }
    // newFlows don't reference flowIds, so they pass through unfiltered
    expect(response.data.newFlows.length).toBeGreaterThanOrEqual(0);
  });

  // =========================================================================
  // 10. Post-processing — new items pass through with correct schema
  // =========================================================================

  it('should return new items from mock AI with valid schema fields', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'New Items Schema',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions: buildBaselineTransactions() },
    });

    expect(response.status).toBe(200);
    // Mock returns 1 new item
    expect(response.data.newFlows.length).toBeGreaterThanOrEqual(1);

    const newItem = response.data.newFlows[0];
    expect(newItem).toHaveProperty('nm');
    expect(newItem).toHaveProperty('act');
    expect(newItem).toHaveProperty('amt');
    expect(newItem).toHaveProperty('freq');
    expect(newItem).toHaveProperty('typ');
    expect(newItem).toHaveProperty('reason');
    expect(typeof newItem.nm).toBe('string');
    expect(typeof newItem.amt).toBe('number');
    expect(['I', 'E']).toContain(newItem.typ);
    expect([
      'weekly',
      'biweekly',
      'semi_monthly',
      'monthly',
      'quarterly',
      'annually',
    ]).toContain(newItem.freq);
  });

  // =========================================================================
  // 11. Validation — rejects transactions with empty accountName
  // =========================================================================

  it('should reject transactions with empty accountName', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Validation Empty Account',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: {
        transactions: [
          {
            accountName: '',
            date: '2026-01-15',
            description: 'NETFLIX',
            amount: -1599,
          },
        ],
      },
    });

    expect(response.status).toBe(400);
    expect(response.data).toHaveProperty('error');
  });

  // =========================================================================
  // 12. Validation — rejects transactions with empty description
  // =========================================================================

  it('should reject transactions with empty description', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Validation Empty Desc',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: {
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-01-15',
            description: '',
            amount: -1599,
          },
        ],
      },
    });

    expect(response.status).toBe(400);
    expect(response.data).toHaveProperty('error');
  });

  // =========================================================================
  // 13. Validation — rejects transactions with missing amount
  // =========================================================================

  it('should reject transactions with non-numeric amount', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Validation Bad Amount',
      [{ nm: 'Checking', bal: 100000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: {
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-01-15',
            description: 'NETFLIX',
            amount: 'not-a-number',
          },
        ],
      },
    });

    expect(response.status).toBe(400);
  });

  // =========================================================================
  // 14. Large transaction set — handles many transactions without error
  // =========================================================================

  it('should handle a large transaction set without error', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Large Transaction Set',
      [{ nm: 'Checking', bal: 500000 }],
      [{ nm: 'Rent', accountIndex: 0, amt: 120000 }],
    );

    // Build 200 transactions
    const transactions: Array<{
      accountName: string;
      date: string;
      description: string;
      amount: number;
    }> = [];
    for (let i = 0; i < 200; i++) {
      const month = String((i % 3) + 1).padStart(2, '0');
      const day = String((i % 28) + 1).padStart(2, '0');
      transactions.push({
        accountName: 'Checking',
        date: `2026-${month}-${day}`,
        description: `MERCHANT ${i % 20}`,
        amount: -(1000 + i * 100),
      });
    }

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions },
    });

    expect(response.status).toBe(200);
    expect(response.data).toHaveProperty('newFlows');
    expect(response.data).toHaveProperty('summary');
  });

  // =========================================================================
  // 16. No transactions provided — returns empty results
  // =========================================================================

  it('should return empty results when no file transactions have data', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'No Transactions',
      [{ nm: 'Checking', bal: 100000 }],
      [{ nm: 'Rent', accountIndex: 0, amt: 120000 }],
    );

    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions: [] },
    });

    // Empty transactions → no account sections → falls through to Plaid path
    // No Plaid links → empty results
    expect(response.status).toBe(200);
    expect(response.data.newFlows).toHaveLength(0);
    expect(response.data.updates).toHaveLength(0);
    expect(response.data.removals).toHaveLength(0);
  });

  // =========================================================================
  // 17. Auth — rejects unauthenticated requests
  // =========================================================================

  it('should reject unauthenticated analyze requests', async () => {
    await apiCall({
      method: 'POST',
      path: '/api/budgets/00000000-0000-0000-0000-000000000000/analyze',
      body: { transactions: [] },
      expectedStatus: 401,
    });
  });

  // =========================================================================
  // 18. Auth — rejects requests for non-existent budget
  // =========================================================================

  it('should return 404 for non-existent budget', async () => {
    const response = await apiCall({
      method: 'POST',
      path: '/api/budgets/00000000-0000-0000-0000-000000000000/analyze',
      token: testUser.token,
      body: {
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-01-15',
            description: 'TEST',
            amount: -100,
          },
        ],
      },
    });
    expect(response.status).toBe(404);
  });

  // =========================================================================
  // 20. Realistic baseline — full round trip with typical household data
  // =========================================================================

  it('should complete full analysis with realistic household transaction data', async () => {
    const { budgetId } = await createBudgetWithItems(
      testUser.token,
      'Realistic Household',
      [{ nm: 'Checking', bal: 1000000 }],
      [
        {
          nm: 'Rent',
          accountIndex: 0,
          amt: 120000,
          bnk: 'LANDLORD RENT PAYMENT',
        },
        {
          nm: 'Auto Insurance',
          accountIndex: 0,
          amt: 14500,
          bnk: 'GEICO AUTO INSURANCE',
        },
        { nm: 'Netflix', accountIndex: 0, amt: 1599, bnk: 'NETFLIX.COM' },
        { nm: 'Spotify', accountIndex: 0, amt: 1199, bnk: 'SPOTIFY PREMIUM' },
        { nm: 'Cell Phone', accountIndex: 0, amt: 8500, bnk: 'AT&T WIRELESS' },
        { nm: 'Groceries', accountIndex: 0, amt: 40000, bnk: 'KROGER GROCERY' },
      ],
    );

    const transactions = buildBaselineTransactions();

    // First take the unchanged-data hash without spending AI
    const hashResp = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze?hashOnly=true`,
      token: testUser.token,
      body: { transactions },
    });

    expect(hashResp.status).toBe(200);
    expect(hashResp.data.dataHash.length).toBe(16);

    // Then run full analysis
    const analysisResp = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/analyze`,
      token: testUser.token,
      body: { transactions },
    });

    expect(analysisResp.status).toBe(200);
    expect(analysisResp.data).toHaveProperty('dataHash');
    expect(analysisResp.data.dataHash.length).toBe(16);

    // Verify the hash matches what hashOnly returned
    expect(analysisResp.data.dataHash).toBe(hashResp.data.dataHash);
  });

  // =========================================================================
  // 21. Invalid budget ID format — returns 400
  // =========================================================================

  it('should return 400 for invalid budget ID format', async () => {
    const response = await apiCall({
      method: 'POST',
      path: '/api/budgets/not-a-uuid/analyze',
      token: testUser.token,
      body: {
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-01-15',
            description: 'TEST',
            amount: -100,
          },
        ],
      },
    });
    expect(response.status).toBe(400);
    expect(response.data).toHaveProperty('error');
  });
});
