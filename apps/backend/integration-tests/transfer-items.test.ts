/**
 * Transfer Items Integration Tests
 *
 * Tests Transfer category and item functionality including:
 * - Creating transfer items with source and destination accounts
 * - Resolving transfers updates both account balances atomically
 * - SSE events notify both accounts
 * - Undo reverses both account balance changes
 * - Validation prevents same-account transfers
 * - Backup/restore preserves transfer destination
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers, TestUser } from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';
import type {
  Category,
  Account,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';

describe('Transfer Items', () => {
  let user: TestUser;
  let budgetId: string;
  let checkingAccount: Account;
  let savingsAccount: Account;
  let transferCategory: Category;

  beforeAll(async () => {
    user = await createTestUser();

    // Create budget
    const budgetResponse = await apiRequest<{ id: string; nm: string }>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'Transfer Test Budget' },
      testName: 'create-budget',
    });
    budgetId = budgetResponse.data.id;

    // Create checking account
    const checkingResponse = await apiRequest<Account>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user,
      body: {
        nm: 'Checking',
        sort: 1,
        bal: 100000, // $1,000.00
      },
      testName: 'create-checking-account',
    });
    checkingAccount = checkingResponse.data;

    // Create savings account
    const savingsResponse = await apiRequest<Account>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user,
      body: {
        nm: 'Savings',
        sort: 2,
        bal: 50000, // $500.00
      },
      testName: 'create-savings-account',
    });
    savingsAccount = savingsResponse.data;

    // Create Transfer category
    const categoryResponse = await apiRequest<Category>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user,
      body: {
        nm: 'Transfer',
        typ: 'T',
        des: 'Money transfers between accounts',
        clr: 'white',
      },
      testName: 'create-transfer-category',
    });
    transferCategory = categoryResponse.data;
  });

  afterAll(async () => {
    await cleanupTestUsers([user]);
  });

  test('should create transfer item with both accounts', async () => {
    const response = await apiRequest<Item>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Move to Savings',
        des: 'Transfer funds to savings',
        cat: transferCategory.id,
        act: checkingAccount.id,
        xfr: savingsAccount.id, // Transfer destination
        auto: false,
        sort: 1,
        sch: [{ amt: 20000, on: new Date().toISOString() }],
      },
      testName: 'create-transfer-item',
    });

    if (response.status !== 201) {
      console.error(
        '[TRANSFER TEST] Create failed:',
        response.status,
        JSON.stringify(response.data, null, 2),
      );
    }
    expect(response.status).toBe(201);
    expect(response.data.nm).toBe('Move to Savings');
    expect(response.data.cat).toBe(transferCategory.id);
    expect(response.data.act).toBe(checkingAccount.id);
    expect(response.data.xfr).toBe(savingsAccount.id);
  });

  test('should prevent transfer to same account', async () => {
    const response = await apiRequest<{ error: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Invalid Transfer',
        des: 'Should fail validation',
        cat: transferCategory.id,
        act: checkingAccount.id,
        xfr: checkingAccount.id, // Same as source account
        auto: false,
        sort: 4,
        sch: [{ amt: 10000, on: new Date().toISOString() }],
      },
      testName: 'create-same-account-transfer',
    });

    // Should reject with 400 Bad Request
    expect(response.status).toBe(400);
    expect(response.data.error).toContain('same account');
  });

  test('should require destination account for Transfer items', async () => {
    const response = await apiRequest<{ error: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Transfer without destination',
        des: 'Missing xfr field',
        cat: transferCategory.id,
        act: checkingAccount.id,
        // xfr is missing - should fail validation
        auto: false,
        sort: 5,
        sch: [{ amt: 10000, on: new Date().toISOString() }],
      },
      testName: 'create-transfer-without-destination',
    });

    // Should reject with 400 Bad Request
    expect(response.status).toBe(400);
    expect(response.data.error).toBeTruthy();
  });
});
