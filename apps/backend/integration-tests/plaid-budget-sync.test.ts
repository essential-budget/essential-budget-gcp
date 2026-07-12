#!/usr/bin/env bun
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Plaid Budget Analysis Integration Tests
 *
 * Tests:
 * - AI-powered budget analysis (POST /api/budgets/:budgetId/analyze)
 * - Budget deletion preserving Plaid items
 * - plaid_data_present one-way flag protection
 * - Subscription cancellation Plaid cleanup
 * - Link/unlink endpoint RLS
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

/** Seeds Plaid items, accounts, recurring streams, and transactions */
async function seedPlaidData(pgUserId: string): Promise<{
  plaidItemId: string;
  plaidAccountId: string;
}> {
  const testDb = getTestDb();

  const [plaidItem] = await testDb<Array<{ id: string }>>`
    INSERT INTO plaid_items (user_id, access_token, item_id, institution_id, institution_name, status)
    VALUES (${pgUserId}::uuid, 'encrypted-fake-token', 'test-item-id', 'ins_test', 'Test Bank', 'active')
    RETURNING id
  `;

  const [plaidAccount] = await testDb<Array<{ id: string }>>`
    INSERT INTO plaid_accounts (plaid_item_id, account_id, name, official_name, type, subtype, mask)
    VALUES (${plaidItem.id}::uuid, 'test-plaid-acct-id', 'Test Checking', 'TOTAL CHECKING', 'depository', 'checking', '1234')
    RETURNING id
  `;

  // Recurring streams
  const streams = [
    {
      streamId: 'stream-netflix',
      merchant: 'Netflix',
      freq: 'MONTHLY',
      amount: 1599,
      type: 'outflow',
      category: 'ENTERTAINMENT',
    },
    {
      streamId: 'stream-salary',
      merchant: 'Employer Inc',
      freq: 'BIWEEKLY',
      amount: 300000,
      type: 'inflow',
      category: 'INCOME',
    },
  ];

  for (const s of streams) {
    await testDb`
      INSERT INTO plaid_recurring_streams (
        plaid_account_id, stream_id, stream_type, merchant_name, description,
        frequency, average_amount, last_amount, first_date, last_date,
        predicted_next_date, is_active, status, category_primary, iso_currency_code
      ) VALUES (
        ${plaidAccount.id}::uuid, ${s.streamId}, ${s.type}, ${s.merchant},
        ${s.merchant + ' payment'}, ${s.freq}, ${s.amount}, ${s.amount},
        '2025-06-01', '2026-03-15', '2026-04-15', true, 'MATURE', ${s.category}, 'USD'
      )
    `;
  }

  // Transactions
  const txs = [
    { desc: 'Netflix', amount: -1599, date: '2026-01-15' },
    { desc: 'Netflix', amount: -1599, date: '2026-02-15' },
    { desc: 'Netflix', amount: -1599, date: '2026-03-15' },
    { desc: 'Employer Inc', amount: 300000, date: '2026-01-01' },
    { desc: 'Employer Inc', amount: 300000, date: '2026-01-15' },
    { desc: 'GROCERY STORE', amount: -8500, date: '2026-01-07' },
    { desc: 'GROCERY STORE', amount: -9200, date: '2026-01-14' },
    { desc: 'GROCERY STORE', amount: -7800, date: '2026-01-21' },
  ];

  for (const tx of txs) {
    const hash = `hash-${tx.desc.replace(/\s/g, '-').toLowerCase()}-${tx.date}`;
    await testDb`
      INSERT INTO plaid_synced_transactions (
        plaid_account_id, plaid_transaction_id, date, description, amount, hash
      ) VALUES (
        ${plaidAccount.id}::uuid, ${`tx-${hash}`}, ${tx.date}, ${tx.desc}, ${tx.amount}, ${hash}
      )
    `;
  }

  return { plaidItemId: plaidItem.id, plaidAccountId: plaidAccount.id };
}

/**
 * Creates a budget with a Plaid-linked account via API + direct DB setup.
 * This replaces the deleted POST /api/plaid/create-budget endpoint.
 */
async function createPlaidLinkedBudget(
  pgUserId: string,
  token: string,
  plaidAccountId: string,
  budgetName: string,
): Promise<string> {
  const testDb = getTestDb();

  // Create budget via API
  const response = await apiCall({
    method: 'POST',
    path: '/api/budgets',
    token,
    body: { nm: budgetName, cur: 'USD' },
    expectedStatus: 201,
  });
  const budgetId = response.data.id;

  // Create an account and link to Plaid via DB
  const accountResponse = await apiCall({
    method: 'POST',
    path: `/api/budgets/${budgetId}/accounts`,
    token,
    body: { nm: 'Test Checking', bal: 10000, sort: 100 },
    expectedStatus: 201,
  });
  const accountId = accountResponse.data.id;

  // Set forward link (account → plaid) and reverse link (plaid → account)
  await testDb`UPDATE accounts SET plaid_account_id = ${plaidAccountId}::uuid WHERE id = ${accountId}::uuid`;
  await testDb`UPDATE plaid_accounts SET budget_account_id = ${accountId}::uuid WHERE id = ${plaidAccountId}::uuid`;

  // Set plaid_data_present
  await testDb`UPDATE budgets SET plaid_data_present = true WHERE id = ${budgetId}::uuid`;

  return budgetId;
}

async function cleanupPlaidData(pgUserId: string): Promise<void> {
  const testDb = getTestDb();
  await testDb`DELETE FROM plaid_items WHERE user_id = ${pgUserId}::uuid`;
}

async function getPostgresUserId(firebaseUid: string): Promise<string> {
  const testDb = getTestDb();
  const [user] = await testDb<
    Array<{ id: string }>
  >`SELECT id FROM users WHERE firebase_uid = ${firebaseUid}`;
  return user.id;
}

describe('Plaid Budget Analysis', () => {
  let testUser: TestUser;
  let pgUserId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    testUser = await createTestUser({
      email: 'test-plaid-analysis@test.com',
      displayName: 'Plaid Analysis Test User',
    });
    await setUsernameForTestUser(testUser);
    await db.grantPremiumByFirebaseUid(testUser.uid);
    pgUserId = await getPostgresUserId(testUser.uid);
  });

  afterAll(async () => {
    await cleanupPlaidData(pgUserId);
    await redis.close();
    await db.close();
    const testDb = getTestDb();
    await testDb.end();
    await cleanupTestUsers([testUser]);
  });

  beforeEach(async () => {
    await db.clearBudgetCreationLog(testUser.uid);
    await cleanupPlaidData(pgUserId);
    await redis.clearRateLimits(`analyze:*`);
  });

  // ==========================================================================
  // Budget Analysis
  // ==========================================================================

  describe('POST /api/budgets/:budgetId/analyze', () => {
    it('should return analysis with structured response', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Analysis Test',
      );

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/analyze`,
        token: testUser.token,
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('newFlows');
      expect(response.data).toHaveProperty('updates');
      expect(response.data).toHaveProperty('removals');
      expect(response.data).toHaveProperty('summary');
      expect(Array.isArray(response.data.newFlows)).toBe(true);
      expect(Array.isArray(response.data.updates)).toBe(true);
      expect(Array.isArray(response.data.removals)).toBe(true);
    });

    it('should return empty for budget with no Plaid links', async () => {
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Non-Plaid Budget', cur: 'USD' },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${createResponse.data.id}/analyze`,
        token: testUser.token,
        expectedStatus: 200,
      });

      expect(response.data.newFlows).toHaveLength(0);
      expect(response.data.updates).toHaveLength(0);
      expect(response.data.removals).toHaveLength(0);
    });

    it('should reject without authentication', async () => {
      await apiCall({
        method: 'POST',
        path: '/api/budgets/00000000-0000-0000-0000-000000000000/analyze',
        expectedStatus: 401,
      });
    });

    it('should reject for non-existent budget', async () => {
      const response = await apiCall({
        method: 'POST',
        path: '/api/budgets/00000000-0000-0000-0000-000000000000/analyze',
        token: testUser.token,
      });
      expect(response.status).toBe(404);
    });

    // ========================================================================
    // File upload path (transactions in request body)
    // ========================================================================

    it('should accept file-uploaded transactions and return analysis', async () => {
      // Create a budget with an account (no Plaid link needed)
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'File Upload Analysis', cur: 'USD' },
        expectedStatus: 201,
      });
      const budgetId = createResponse.data.id;

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser.token,
        body: { nm: 'Checking', bal: 10000, sort: 100 },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/analyze`,
        token: testUser.token,
        body: {
          transactions: [
            {
              accountName: 'Checking',
              date: '2026-03-01',
              description: 'Netflix',
              amount: -1599,
            },
            {
              accountName: 'Checking',
              date: '2026-03-08',
              description: 'Spotify',
              amount: -999,
            },
            {
              accountName: 'Checking',
              date: '2026-03-15',
              description: 'Netflix',
              amount: -1599,
            },
            {
              accountName: 'Checking',
              date: '2026-02-01',
              description: 'Netflix',
              amount: -1599,
            },
          ],
        },
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('newFlows');
      expect(response.data).toHaveProperty('updates');
      expect(response.data).toHaveProperty('removals');
      expect(response.data).toHaveProperty('summary');
      expect(Array.isArray(response.data.newFlows)).toBe(true);
      // dataHash is present when AI completes, but may be absent if AI returns no content
      // in test environments — so we only check the structural response
    });

    it('should return empty when file transactions array is empty', async () => {
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Empty File Analysis', cur: 'USD' },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${createResponse.data.id}/analyze`,
        token: testUser.token,
        body: { transactions: [] },
      });

      // Empty transactions array is valid but produces no account sections
      // Falls through to Plaid path (no linked accounts) → returns "No bank accounts linked"
      expect(response.status).toBe(200);
    });

    it('should reject invalid transaction format', async () => {
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Invalid Format Budget', cur: 'USD' },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${createResponse.data.id}/analyze`,
        token: testUser.token,
        body: {
          transactions: [
            {
              accountName: '',
              date: '2026-03-01',
              description: 'Netflix',
              amount: -1599,
            }, // empty accountName
          ],
        },
      });

      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty('error');
    });

    // ========================================================================
    // promptOnly query parameter
    // ========================================================================

    it('rejects promptOnly=true on the deterministic Plaid path (no AI prompt generated)', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Prompt Only Test',
      );

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/analyze?promptOnly=true`,
        token: testUser.token,
      });

      // Plaid-linked budgets use the deterministic compute path, which never
      // builds an AI prompt — so promptOnly has nothing to return.
      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty('error');
      expect(response.data).not.toHaveProperty('prompt');
      expect(response.data).not.toHaveProperty('newFlows');
    });

    it('should return prompt text with promptOnly=true (file upload path)', async () => {
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'File Prompt Only', cur: 'USD' },
        expectedStatus: 201,
      });
      const budgetId = createResponse.data.id;

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser.token,
        body: { nm: 'Checking', bal: 5000, sort: 100 },
        expectedStatus: 201,
      });

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/analyze?promptOnly=true`,
        token: testUser.token,
        body: {
          transactions: [
            {
              accountName: 'Checking',
              date: '2026-03-01',
              description: 'Netflix',
              amount: -1599,
            },
          ],
        },
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('prompt');
      expect(typeof response.data.prompt).toBe('string');
      expect(response.data.prompt).toContain('Netflix'); // Prompt should include transaction data
      expect(response.data).not.toHaveProperty('newFlows');
    });

    // ========================================================================
    // hashOnly + file upload interaction
    // ========================================================================

    it('should return consistent hash for same file transactions', async () => {
      const createResponse = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Hash Consistency', cur: 'USD' },
        expectedStatus: 201,
      });
      const budgetId = createResponse.data.id;

      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser.token,
        body: { nm: 'Savings', bal: 0, sort: 100 },
        expectedStatus: 201,
      });

      const transactions = [
        {
          accountName: 'Savings',
          date: '2026-03-01',
          description: 'Test',
          amount: -500,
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

      expect(response1.status).toBe(200);
      expect(response2.status).toBe(200);
      expect(response1.data.dataHash).toBe(response2.data.dataHash);
    });
  });

  // ==========================================================================
  // Budget deletion preserves Plaid items
  // ==========================================================================

  describe('Budget deletion preserves Plaid items', () => {
    it('should keep plaid_items after budget deletion', async () => {
      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Delete Test',
      );

      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      const testDb = getTestDb();
      const [plaidItem] = await testDb<
        Array<{ id: string }>
      >`SELECT id FROM plaid_items WHERE id = ${plaidItemId}::uuid`;
      expect(plaidItem).toBeDefined();

      const [plaidAccount] = await testDb<
        Array<{ budget_account_id: string | null }>
      >`
        SELECT budget_account_id FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(plaidAccount).toBeDefined();
      expect(plaidAccount.budget_account_id).toBeNull();
    });
  });

  // ==========================================================================
  // plaid_data_present one-way flag
  // ==========================================================================

  describe('plaid_data_present one-way flag', () => {
    it('should not allow setting plaid_data_present back to false', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Flag Test',
      );

      const testDb = getTestDb();
      await testDb`UPDATE budgets SET plaid_data_present = false WHERE id = ${budgetId}::uuid`;

      const [budget] = await testDb<Array<{ plaid_data_present: boolean }>>`
        SELECT plaid_data_present FROM budgets WHERE id = ${budgetId}::uuid
      `;
      expect(budget.plaid_data_present).toBe(true);
    });
  });

  // ==========================================================================
  // Subscription cancellation Plaid cleanup
  // ==========================================================================

  describe('Subscription cancellation Plaid cleanup', () => {
    it('should disconnect Plaid data when subscription is cancelled', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Cancel Test',
      );

      const testDb = getTestDb();

      // Verify link exists
      const [accountBefore] = await testDb<
        Array<{ plaid_account_id: string | null }>
      >`
        SELECT plaid_account_id FROM accounts WHERE budget_id = ${budgetId}::uuid AND plaid_account_id IS NOT NULL LIMIT 1
      `;
      expect(accountBefore.plaid_account_id).toBeTruthy();

      // Simulate cancellation cleanup
      await testDb`
        UPDATE accounts a SET plaid_account_id = NULL
        FROM budget_access ba
        WHERE a.budget_id = ba.budget_id AND ba.shared_with_user_id = ${pgUserId}::uuid AND a.plaid_account_id IS NOT NULL
      `;
      await testDb`DELETE FROM plaid_items WHERE user_id = ${pgUserId}::uuid`;

      // Verify cleanup
      const [accountAfter] = await testDb<
        Array<{ plaid_account_id: string | null }>
      >`
        SELECT plaid_account_id FROM accounts WHERE budget_id = ${budgetId}::uuid LIMIT 1
      `;
      expect(accountAfter.plaid_account_id).toBeNull();

      const plaidItems = await testDb<
        Array<{ id: string }>
      >`SELECT id FROM plaid_items WHERE user_id = ${pgUserId}::uuid`;
      expect(plaidItems).toHaveLength(0);

      // plaid_data_present stays true
      const [budget] = await testDb<Array<{ plaid_data_present: boolean }>>`
        SELECT plaid_data_present FROM budgets WHERE id = ${budgetId}::uuid
      `;
      expect(budget.plaid_data_present).toBe(true);

      // Budget still accessible
      const budgetResponse = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        token: testUser.token,
        expectedStatus: 200,
      });
      expect(budgetResponse.data.id).toBe(budgetId);
    });
  });

  // ==========================================================================
  // Link/Unlink endpoint RLS
  // ==========================================================================

  describe('Link/Unlink endpoint RLS', () => {
    it('should reject linking to another users budget account', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);

      const testUser2 = await createTestUser({
        email: 'test-plaid-rls@test.com',
        displayName: 'Plaid RLS Test User',
      });
      await setUsernameForTestUser(testUser2);
      await db.grantPremiumByFirebaseUid(testUser2.uid);

      const user2Budget = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser2.token,
        body: { nm: 'User2 Budget', cur: 'USD' },
        expectedStatus: 201,
      });
      const user2Account = await apiCall({
        method: 'POST',
        path: `/api/budgets/${user2Budget.data.id}/accounts`,
        token: testUser2.token,
        body: { nm: 'User2 Checking', bal: 0, sort: 100 },
        expectedStatus: 201,
      });

      const linkResponse = await apiCall({
        method: 'PUT',
        path: `/api/plaid/accounts/${plaidAccountId}/link`,
        token: testUser.token,
        body: { budgetAccountId: user2Account.data.id },
      });

      expect(linkResponse.status).toBe(403);
      await cleanupTestUsers([testUser2]);
    });
  });

  // ==========================================================================
  // Link/Unlink atomicity — both sides of the bidirectional link stay consistent
  // ==========================================================================

  describe('Link/Unlink atomicity', () => {
    it('should set both forward and reverse links atomically on link', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);

      // Create budget + account
      const budgetResp = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'Link Atom Test', cur: 'USD' },
        expectedStatus: 201,
      });
      const accountResp = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetResp.data.id}/accounts`,
        token: testUser.token,
        body: { nm: 'Checking', bal: 0, sort: 100 },
        expectedStatus: 201,
      });
      const budgetAccountId = accountResp.data.id;

      // Link via API
      const linkResp = await apiCall({
        method: 'PUT',
        path: `/api/plaid/accounts/${plaidAccountId}/link`,
        token: testUser.token,
        body: { budgetAccountId },
      });
      expect(linkResp.status).toBe(200);

      // Verify both sides are linked
      const testDb = getTestDb();
      const [budgetAccount] = await testDb<
        Array<{ plaid_account_id: string | null }>
      >`
        SELECT plaid_account_id FROM accounts WHERE id = ${budgetAccountId}::uuid
      `;
      expect(budgetAccount.plaid_account_id).toBe(plaidAccountId);

      const [plaidAccount] = await testDb<
        Array<{ budget_account_id: string | null }>
      >`
        SELECT budget_account_id FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(plaidAccount.budget_account_id).toBe(budgetAccountId);
    });

    it('should clear both forward and reverse links atomically on unlink', async () => {
      const { plaidAccountId } = await seedPlaidData(pgUserId);

      // Create linked budget
      const budgetId = await createPlaidLinkedBudget(
        pgUserId,
        testUser.token,
        plaidAccountId,
        'Unlink Atom Test',
      );

      const testDb = getTestDb();

      // Verify links exist before unlink
      const [linkedAccount] = await testDb<
        Array<{ id: string; plaid_account_id: string }>
      >`
        SELECT id, plaid_account_id FROM accounts WHERE budget_id = ${budgetId}::uuid AND plaid_account_id IS NOT NULL LIMIT 1
      `;
      expect(linkedAccount.plaid_account_id).toBe(plaidAccountId);

      // Unlink via API
      const unlinkResp = await apiCall({
        method: 'DELETE',
        path: `/api/plaid/accounts/${plaidAccountId}/link`,
        token: testUser.token,
      });
      expect(unlinkResp.status).toBe(200);

      // Verify both sides are cleared
      const [budgetAccountAfter] = await testDb<
        Array<{ plaid_account_id: string | null }>
      >`
        SELECT plaid_account_id FROM accounts WHERE id = ${linkedAccount.id}::uuid
      `;
      expect(budgetAccountAfter.plaid_account_id).toBeNull();

      const [plaidAccountAfter] = await testDb<
        Array<{ budget_account_id: string | null }>
      >`
        SELECT budget_account_id FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(plaidAccountAfter.budget_account_id).toBeNull();
    });
  });

  // ==========================================================================
  // History preservation on item deletion (migration 041)
  // ==========================================================================

  describe('History preservation on item deletion', () => {
    it('should preserve history records when budget flows are deleted', async () => {
      const testDb = getTestDb();

      // Verify migration 041 is applied (flow_id nullable with ON DELETE SET NULL)
      const [colInfo] = await testDb<Array<{ is_nullable: string }>>`
        SELECT is_nullable FROM information_schema.columns
        WHERE table_name = 'history' AND column_name = 'flow_id'
      `;
      if (colInfo?.is_nullable !== 'YES') {
        console.log('[SKIP] Migration 041 not applied — run reset-local-db.sh');
        return;
      }

      // Create budget with an item
      const budgetResp = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        token: testUser.token,
        body: { nm: 'History Preserve Test', cur: 'USD' },
        expectedStatus: 201,
      });
      const budgetId = budgetResp.data.id;

      const catResp = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        token: testUser.token,
        body: { nm: 'Bills', typ: 'E', icn: 'Receipt' },
        expectedStatus: 201,
      });
      const accountResp = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser.token,
        body: { nm: 'Checking', bal: 5000, sort: 100 },
        expectedStatus: 201,
      });

      const itemResp = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        token: testUser.token,
        body: {
          nm: 'Netflix',
          act: accountResp.data.id,
          cat: catResp.data.id,
          sch: [{ amt: 1599, rep: true, dts: [15] }],
        },
        expectedStatus: 201,
      });
      const itemId = itemResp.data.id;

      // Create a history record for this item via DB (simulates a resolved payment)
      await testDb`
        INSERT INTO history (budget_id, flow_id, name, amount, account_name, category_name, category_type, status, due_date, paid_date, position)
        VALUES (${budgetId}::uuid, ${itemId}::uuid, 'Netflix', 1599, 'Checking', 'Bills', 'E', 'R', CURRENT_DATE, CURRENT_DATE, 0)
      `;

      // Verify history exists
      const [historyBefore] = await testDb<Array<{ flow_id: string }>>`
        SELECT flow_id FROM history WHERE budget_id = ${budgetId}::uuid AND name = 'Netflix'
      `;
      expect(historyBefore.flow_id).toBe(itemId);

      // Delete the item
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser.token,
        expectedStatus: 200,
      });

      // Verify history is preserved with flow_id set to NULL (not cascaded)
      const historyAfter = await testDb<
        Array<{ flow_id: string | null; name: string }>
      >`
        SELECT flow_id, name FROM history WHERE budget_id = ${budgetId}::uuid AND name = 'Netflix'
      `;
      expect(historyAfter.length).toBeGreaterThan(0);
      expect(historyAfter[0].flow_id).toBeNull();
      expect(historyAfter[0].name).toBe('Netflix');
    });
  });

  // ==========================================================================
  // Subscription status returns correct fields via pgUserId
  // ==========================================================================

  describe('Subscription status field completeness', () => {
    it('should return all expected fields including signup credits and manual override', async () => {
      const response = await apiCall({
        method: 'GET',
        path: '/api/subscription/status',
        token: testUser.token,
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('subscriptionStatus');
      expect(response.data).toHaveProperty('subscriptionTier');
      expect(response.data).toHaveProperty('isPremium');
      expect(response.data).toHaveProperty('subscriptionPeriodEnd');
      expect(response.data).toHaveProperty('receivedSignupCredits');
      expect(response.data).toHaveProperty('manualPremiumOverride');
      expect(typeof response.data.receivedSignupCredits).toBe('boolean');
      expect(typeof response.data.manualPremiumOverride).toBe('boolean');
    });
  });

  // ==========================================================================
  // /api/plaid/transactions status gate
  //
  // Both `requires_update` (Plaid asked the user to log in again) and
  // `disabled` (user revoked permission at the bank) must short-circuit with
  // the same friendly 409 / ITEM_LOGIN_REQUIRED so the UI can surface the
  // Reconnect CTA. Without the `disabled` branch, the route falls through to
  // a real Plaid API call with a stale token and the user sees a generic
  // 5xx instead of the recoverable prompt.
  // ==========================================================================

  describe('POST /api/plaid/transactions blocks broken statuses', () => {
    // The route's status gate runs BEFORE PlaidService is constructed and
    // BEFORE the access token is decrypted, so a fake encrypted token is
    // fine: the gate fires first and returns 409 with a flat payload that
    // the mobile client (usePlaidTransactions) keys on.
    //
    // Response shape (produced by the global onError handler in
    // apps/backend/src/index.ts when an HTTPException carries a `cause`):
    //   { error: '<message>', code: 'ITEM_LOGIN_REQUIRED', itemId, institutionName }

    it('returns 409 ITEM_LOGIN_REQUIRED when item is requires_update', async () => {
      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);
      const testDb = getTestDb();
      await testDb`UPDATE plaid_items SET status = 'requires_update' WHERE id = ${plaidItemId}::uuid`;

      const response = await apiCall({
        method: 'POST',
        path: '/api/plaid/transactions',
        token: testUser.token,
        body: { accountIds: [plaidAccountId] },
      });

      expect(response.status).toBe(409);
      expect(response.data.code).toBe('ITEM_LOGIN_REQUIRED');
      expect(response.data.itemId).toBe(plaidItemId);
      expect(response.data.institutionName).toBe('Test Bank');
    });

    it('returns 409 ITEM_LOGIN_REQUIRED when item is disabled (permission revoked at bank)', async () => {
      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);
      const testDb = getTestDb();
      await testDb`UPDATE plaid_items SET status = 'disabled' WHERE id = ${plaidItemId}::uuid`;

      const response = await apiCall({
        method: 'POST',
        path: '/api/plaid/transactions',
        token: testUser.token,
        body: { accountIds: [plaidAccountId] },
      });

      expect(response.status).toBe(409);
      expect(response.data.code).toBe('ITEM_LOGIN_REQUIRED');
      expect(response.data.itemId).toBe(plaidItemId);
      expect(response.data.institutionName).toBe('Test Bank');
    });
  });

  // ==========================================================================
  // USER_ACCOUNT_REVOKED webhook path: deleteAccountByPlaidAccountId
  //
  // The webhook handler at apps/backend/src/routes/webhooks/plaid.webhook.ts
  // can't be exercised end-to-end without Plaid-signed webhooks, but its
  // data-cleanup branch goes through plaidRepo.deleteAccountByPlaidAccountId
  // which we can test directly. The same method is used by the verify-update
  // account-set reconciliation in plaid-manage.routes.ts, so coverage here
  // protects both paths.
  // ==========================================================================

  describe('plaidRepo.deleteAccountByPlaidAccountId', () => {
    it('removes a Plaid account scoped to (user, item, plaidAccountId) and cascades synced transactions', async () => {
      const { createPlaidRepository } = await import(
        '../src/repositories/plaid.repository'
      );
      const repo = createPlaidRepository();

      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);
      const testDb = getTestDb();
      // Look up the bank-side account_id (varchar) we seeded.
      const [{ account_id: bankAccountId }] = await testDb<
        Array<{ account_id: string }>
      >`
        SELECT account_id FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;

      // Seed a synced transaction so we can assert CASCADE.
      await testDb`
        INSERT INTO plaid_synced_transactions
          (plaid_account_id, plaid_transaction_id, date, description, amount, hash)
        VALUES
          (${plaidAccountId}::uuid, 'txn-test-1', '2026-05-01', 'Test', 1000, 'h1')
      `;

      const result = await repo.deleteAccountByPlaidAccountId(
        pgUserId,
        plaidItemId,
        bankAccountId,
      );

      expect(result.deleted).toBe(true);
      const [{ count: accountCount }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(accountCount).toBe(0);

      const [{ count: txCount }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count FROM plaid_synced_transactions WHERE plaid_account_id = ${plaidAccountId}::uuid
      `;
      expect(txCount).toBe(0);
    });

    it('returns deleted=false and does not touch other accounts when the plaidAccountId does not match', async () => {
      const { createPlaidRepository } = await import(
        '../src/repositories/plaid.repository'
      );
      const repo = createPlaidRepository();

      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);

      const result = await repo.deleteAccountByPlaidAccountId(
        pgUserId,
        plaidItemId,
        'unknown-bank-account-id',
      );

      expect(result.deleted).toBe(false);
      const testDb = getTestDb();
      const [{ count }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(count).toBe(1);
    });

    it('refuses to delete when the item belongs to a different user', async () => {
      const { createPlaidRepository } = await import(
        '../src/repositories/plaid.repository'
      );
      const repo = createPlaidRepository();

      const { plaidItemId, plaidAccountId } = await seedPlaidData(pgUserId);
      const testDb = getTestDb();
      const [{ account_id: bankAccountId }] = await testDb<
        Array<{ account_id: string }>
      >`
        SELECT account_id FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;

      const otherUserId = '00000000-0000-4000-a000-000000000099';
      const result = await repo.deleteAccountByPlaidAccountId(
        otherUserId,
        plaidItemId,
        bankAccountId,
      );

      expect(result.deleted).toBe(false);
      const [{ count }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count FROM plaid_accounts WHERE id = ${plaidAccountId}::uuid
      `;
      expect(count).toBe(1);
    });
  });

  describe('plaidRepo.createAccounts', () => {
    it('is idempotent for duplicate newly authorized Plaid accounts', async () => {
      const { createPlaidRepository } = await import(
        '../src/repositories/plaid.repository'
      );
      const repo = createPlaidRepository();

      const { plaidItemId } = await seedPlaidData(pgUserId);
      const account = {
        accountId: 'newly-authorized-race-account-id',
        name: 'New Savings',
        officialName: 'New Savings Official',
        type: 'depository',
        subtype: 'savings',
        mask: '5678',
      };

      const [first, second] = await Promise.all([
        repo.createAccounts(pgUserId, plaidItemId, [account]),
        repo.createAccounts(pgUserId, plaidItemId, [account]),
      ]);

      expect(first).toHaveLength(1);
      expect(second).toHaveLength(1);

      const testDb = getTestDb();
      const [{ count }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count
        FROM plaid_accounts
        WHERE plaid_item_id = ${plaidItemId}::uuid
          AND account_id = ${account.accountId}
      `;
      expect(count).toBe(1);
    });
  });
});
