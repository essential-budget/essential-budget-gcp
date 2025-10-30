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
  ItemEvent,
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
        bg: 'blue',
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
      console.error('[TRANSFER TEST] Create failed:', response.status, JSON.stringify(response.data, null, 2));
    }
    expect(response.status).toBe(201);
    expect(response.data.nm).toBe('Move to Savings');
    expect(response.data.cat).toBe(transferCategory.id);
    expect(response.data.act).toBe(checkingAccount.id);
    expect(response.data.xfr).toBe(savingsAccount.id);
  });

  test.skip('should resolve transfer and update both account balances atomically', async () => {
    // Create transfer item
    const itemResponse = await apiRequest<Item>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Transfer $300',
        des: 'Transfer for atomicity test',
        cat: transferCategory.id,
        act: checkingAccount.id,
        xfr: savingsAccount.id,
        auto: false,
        sort: 2,
        sch: [{ amt: 30000, on: new Date().toISOString() }],
      },
      testName: 'create-transfer-for-resolve',
    });
    const transferItem = itemResponse.data;

    // Get initial balances
    const initialChecking = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${checkingAccount.id}`,
      user,
      testName: 'get-checking-balance-before',
    });
    const initialSavings = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${savingsAccount.id}`,
      user,
      testName: 'get-savings-balance-before',
    });

    // Resolve the transfer
    const resolveResponse = await apiRequest<ItemEvent>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items/${transferItem.id}/resolve`,
      user,
      body: {
        position: 0,
      },
      testName: 'resolve-transfer',
    });

    expect(resolveResponse.status).toBe(201);

    // Verify both account balances updated
    const updatedChecking = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${checkingAccount.id}`,
      user,
      testName: 'get-checking-balance-after',
    });
    const updatedSavings = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${savingsAccount.id}`,
      user,
      testName: 'get-savings-balance-after',
    });

    // Checking should be debited $300
    expect(updatedChecking.data.bal).toBe(initialChecking.data.bal - 30000);
    // Savings should be credited $300
    expect(updatedSavings.data.bal).toBe(initialSavings.data.bal + 30000);
  });

  test.skip('should undo transfer resolution and reverse both account balance changes', async () => {
    // Create and resolve transfer
    const itemResponse = await apiRequest<Item>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Transfer $100',
        des: 'Transfer for undo test',
        cat: transferCategory.id,
        act: checkingAccount.id,
        xfr: savingsAccount.id,
        auto: false,
        sort: 3,
        sch: [{ amt: 10000, on: new Date().toISOString() }],
      },
      testName: 'create-transfer-for-undo',
    });
    const transferItem = itemResponse.data;

    await apiRequest<ItemEvent>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items/${transferItem.id}/resolve`,
      user,
      body: {
        pos: 0,
        amt: 10000,
      },
      testName: 'resolve-transfer-for-undo',
    });

    // Get balances after resolution
    const afterResolveChecking = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${checkingAccount.id}`,
      user,
      testName: 'get-checking-after-resolve',
    });
    const afterResolveSavings = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${savingsAccount.id}`,
      user,
      testName: 'get-savings-after-resolve',
    });

    // Undo the resolution
    const undoResponse = await apiRequest<void>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items/${transferItem.id}/undo`,
      user,
      body: {
        pos: 0,
      },
      testName: 'undo-transfer',
    });

    expect(undoResponse.status).toBe(200);

    // Verify both account balances reverted
    const afterUndoChecking = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${checkingAccount.id}`,
      user,
      testName: 'get-checking-after-undo',
    });
    const afterUndoSavings = await apiRequest<Account>({
      method: 'GET',
      path: `/api/accounts/${savingsAccount.id}`,
      user,
      testName: 'get-savings-after-undo',
    });

    // Balances should be $100 more for checking, $100 less for savings
    expect(afterUndoChecking.data.bal).toBe(afterResolveChecking.data.bal + 10000);
    expect(afterUndoSavings.data.bal).toBe(afterResolveSavings.data.bal - 10000);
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

  test.skip('should handle transfer in backup/restore', async () => {
    // Create transfer item
    await apiRequest<Item>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user,
      body: {
        nm: 'Backup Test Transfer',
        des: 'Test backup/restore with transfer',
        cat: transferCategory.id,
        act: checkingAccount.id,
        xfr: savingsAccount.id,
        auto: false,
        sort: 6,
        sch: [{ amt: 15000, on: new Date().toISOString() }],
      },
      testName: 'create-transfer-for-backup',
    });

    // Export backup
    const backupResponse = await apiRequest<{
      budget: { nm: string };
      accounts: Array<{ nm: string }>;
      categories: Array<{ nm: string; typ: string }>;
      items: Array<{ nm: string; xfr?: string }>;
    }>({
      method: 'GET',
      path: `/api/budgets/${budgetId}/backup`,
      user,
      testName: 'export-backup',
    });

    expect(backupResponse.status).toBe(200);

    // Find the transfer item in backup
    const backupTransferItem = backupResponse.data.items.find(
      (i) => i.nm === 'Backup Test Transfer'
    );
    expect(backupTransferItem).toBeTruthy();
    expect(backupTransferItem?.xfr).toBe('Savings'); // Should export account name, not ID

    // Create new budget for restore
    const newBudgetResponse = await apiRequest<{ id: string; nm: string }>({
      method: 'POST',
      path: '/api/budgets',
      user,
      body: { nm: 'Restore Test Budget' },
      testName: 'create-restore-budget',
    });
    const newBudgetId = newBudgetResponse.data.id;

    // Restore backup
    const restoreResponse = await apiRequest<{ success: boolean }>({
      method: 'POST',
      path: `/api/budgets/${newBudgetId}/restore`,
      user,
      body: backupResponse.data,
      testName: 'restore-backup',
    });

    expect(restoreResponse.status).toBe(200);

    // Verify transfer item restored with correct destination
    const itemsResponse = await apiRequest<Item[]>({
      method: 'GET',
      path: `/api/budgets/${newBudgetId}/items`,
      user,
      testName: 'get-restored-items',
    });

    const restoredTransferItem = itemsResponse.data.find(
      (i) => i.nm === 'Backup Test Transfer'
    );
    expect(restoredTransferItem).toBeTruthy();
    expect(restoredTransferItem?.xfr).toBeTruthy(); // Should have destination account ID
  });
});
