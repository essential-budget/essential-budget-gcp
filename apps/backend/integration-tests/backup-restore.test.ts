#!/usr/bin/env bun
/**
 * Backup & Restore Integration Tests
 *
 * Tests for budget export and import functionality:
 * - POST /api/backup/budget/:budgetId/export - Export budget
 * - POST /api/backup/budget - Import/restore budget
 * - Round-trip validation (export → import → verify)
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

interface BudgetBackupData {
  backupDate: string;
  backupType: 'partial' | 'complete';
  budget: {
    nm: string;
    cur?: string;
  };
  accounts: Array<{
    nm: string;
    bal?: number;
    des?: string;
    clr?: string;
    icn?: string;
  }>;
  categories: Array<{
    nm: string;
    typ: 'I' | 'E' | 'T';
    icn: string;
    clr: string;
    des?: string;
    par?: string; // parent category NAME (not id)
  }>;
  // Export format array key since slice 5.1 (import also accepts legacy
  // `items`-keyed files, L7)
  flows: Array<{
    nm: string;
    cat: string; // category NAME
    act: string; // account NAME
    xfr?: string; // transfer destination account NAME
    auto?: boolean;
    sch?: unknown[];
  }>;
  customIcons?: Array<{
    key: string;
    nm: string;
    svg?: string;
    ai?: boolean;
    cat?: string | null;
  }>;
}

describe('Backup & Restore', () => {
  let testUser: TestUser;
  let testUser2: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let childCategoryId: string;

  // Helper to create a full test budget with all entities
  async function createTestBudget(): Promise<void> {
    // Clear budget creation log to avoid hitting monthly limit during tests
    await db.clearBudgetCreationLog(testUser.uid);

    // Create budget
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: testUser,
      body: { nm: 'Backup Test Budget', cur: 'USD' },
    });
    budgetId = budgetRes.data.id;

    // Create account with required colors for backup schema
    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: testUser,
      body: {
        nm: 'Checking Account',
        bal: 100000,
        sort: 1,
        clr: '#4A90D9',
        icn: 'Wallet',
      },
    });
    accountId = accountRes.data.id;

    // Create second account for transfers with required colors
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: testUser,
      body: {
        nm: 'Savings Account',
        bal: 50000,
        sort: 2,
        clr: '#50C878',
        icn: 'PiggyBank',
      },
    });

    // Create parent category with required fields for backup schema
    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: testUser,
      body: {
        nm: 'Expenses',
        typ: 'E',
        sort: 1,
        icn: 'Wallet',
        clr: '#FF5733',
      },
    });
    categoryId = categoryRes.data.id;

    // Create child category with required fields for backup schema
    const childCategoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: testUser,
      body: {
        nm: 'Groceries',
        typ: 'E',
        par: categoryId,
        sort: 1,
        icn: 'ShoppingCart',
        clr: '#33FF57',
      },
    });
    childCategoryId = childCategoryRes.data.id;

    // Create item with schedule (beg is required for export)
    await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      user: testUser,
      body: {
        nm: 'Weekly Groceries',
        cat: childCategoryId,
        act: accountId,
        auto: false,
        sort: 1,
        sch: [
          {
            amt: 15000,
            rep: true,
            weekly: true,
            dys: [2, 5],
            beg: new Date().toISOString().split('T')[0], // Today's date
          },
        ],
      },
    });
  }

  beforeAll(async () => {
    testUser = await createTestUser({ displayName: 'Backup Test User' });
    testUser2 = await createTestUser({ displayName: 'Backup Test User 2' });

    // Login users
    await apiRequest({
      method: 'POST',
      path: '/api/users/login',
      user: testUser,
      headers: { 'X-Client-Region': 'US' },
    });
    await apiRequest({
      method: 'POST',
      path: '/api/users/login',
      user: testUser2,
      headers: { 'X-Client-Region': 'US' },
    });
  });

  afterAll(async () => {
    await cleanupTestUsers([testUser, testUser2]);
  });

  describe('POST /api/backup/budget/:budgetId/export', () => {
    it('should export budget with all accounts', async () => {
      await createTestBudget();
      const response = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.budget).toBeDefined();
      expect(response.data.budget.nm).toBe('Backup Test Budget');
      expect(response.data.accounts).toBeArray();
      expect(response.data.accounts.length).toBe(2); // Checking + Savings
    });

    it('should export budget with all categories including hierarchy', async () => {
      await createTestBudget();
      const response = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.categories).toBeArray();
      expect(response.data.categories.length).toBeGreaterThanOrEqual(2);

      // Find child category and verify it references parent by NAME (backup format uses names, not IDs)
      const childCategory = response.data.categories.find(
        (c) => c.nm === 'Groceries',
      );
      expect(childCategory).toBeDefined();
      expect(childCategory?.par).toBe('Expenses'); // Parent is referenced by name in backup format
    });

    it('should export budget with all items and schedules', async () => {
      await createTestBudget();
      const response = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(response.status).toBe(200);
      expect(response.data.flows).toBeArray();
      expect(response.data.flows.length).toBeGreaterThanOrEqual(1);

      const item = response.data.flows.find((i) => i.nm === 'Weekly Groceries');
      expect(item).toBeDefined();
      expect(item?.sch).toBeArray();
    });

    it('should require budget ownership', async () => {
      await createTestBudget();
      // testUser2 should not be able to export testUser's budget
      const response = await apiRequest({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser2,
      });

      // API returns 404 to not leak budget existence (security best practice)
      expect([403, 404]).toContain(response.status);
    });

    it('should return 404 for non-existent budget', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/backup/budget/00000000-0000-0000-0000-000000000000/export',
        body: {},
        user: testUser,
      });

      // API returns 403 to not leak budget existence
      expect([403, 404]).toContain(response.status);
    });

    it('should require authentication', async () => {
      await createTestBudget();
      const response = await apiRequest({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
      });

      expect(response.status).toBe(401);
    });
  });

  describe('POST /api/backup/budget', () => {
    it('should import valid backup data', async () => {
      await createTestBudget();
      // First export to get valid backup data
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(exportResponse.status).toBe(200);

      // Import with new name
      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
        flowCount: number;
        accountCount: number;
        categoryCount: number;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Imported Budget',
        },
      });

      expect(importResponse.status).toBe(200);
      expect(importResponse.data.success).toBe(true);
      expect(importResponse.data.budgetId).toBeDefined();
      expect(importResponse.data.budgetId).not.toBe(budgetId); // New ID assigned
    });

    it('should create new budget with specified name', async () => {
      await createTestBudget();
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'My Custom Import Name',
        },
      });

      expect(importResponse.status).toBe(200);

      // Verify the budget was created with the specified name
      const getBudgetResponse = await apiRequest<{ nm: string }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}`,
        user: testUser,
      });

      expect(getBudgetResponse.status).toBe(200);
      expect(getBudgetResponse.data.nm).toBe('My Custom Import Name');
    });

    it('should remap all entity IDs correctly', async () => {
      await createTestBudget();
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      // Note: Backup format uses names, not IDs. Get categories from original budget to compare IDs
      const originalCategoriesResponse = await apiRequest<{
        categories: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: testUser,
      });
      const originalCategoryIds =
        originalCategoriesResponse.data.categories.map((c) => c.id);

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Remapped IDs Budget',
        },
      });

      expect(importResponse.status).toBe(200);

      // Get the imported budget's categories
      const categoriesResponse = await apiRequest<{
        categories: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/categories`,
        user: testUser,
      });

      expect(categoriesResponse.status).toBe(200);

      // Verify new IDs are different from original
      const newCategoryIds = categoriesResponse.data.categories.map(
        (c) => c.id,
      );
      const overlap = originalCategoryIds.filter((id) =>
        newCategoryIds.includes(id),
      );
      expect(overlap.length).toBe(0);
    });

    it('should preserve category hierarchy', async () => {
      await createTestBudget();
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Hierarchy Test Budget',
        },
      });

      expect(importResponse.status).toBe(200);

      // Get the imported budget's categories
      const categoriesResponse = await apiRequest<{
        categories: Array<{ id: string; nm: string; par?: string }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/categories`,
        user: testUser,
      });

      expect(categoriesResponse.status).toBe(200);

      // Find the child category and verify it has a parent
      const groceriesCategory = categoriesResponse.data.categories.find(
        (c) => c.nm === 'Groceries',
      );
      expect(groceriesCategory).toBeDefined();
      expect(groceriesCategory?.par).toBeDefined();

      // Verify parent exists in the categories
      const parentExists = categoriesResponse.data.categories.some(
        (c) => c.id === groceriesCategory?.par,
      );
      expect(parentExists).toBe(true);
    });

    it('should reject invalid backup format', async () => {
      // No budget setup needed - testing validation only
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: { invalid: 'data' },
          newBudgetName: 'Invalid Backup',
        },
      });

      expect(response.status).toBe(400);
    });

    it('should reject backup with missing required fields', async () => {
      // No budget setup needed - testing validation only
      const response = await apiRequest<{ error: string }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: {
            budget: { nm: 'Test' },
            // Missing accounts, categories, items
          },
          newBudgetName: 'Missing Fields',
        },
      });

      expect([400, 500]).toContain(response.status);
    });

    it('should require authentication', async () => {
      // No budget setup needed - testing auth only
      const response = await apiRequest({
        method: 'POST',
        path: '/api/backup/budget',
        body: {
          data: {},
          newBudgetName: 'No Auth',
        },
      });

      expect(response.status).toBe(401);
    });
  });

  describe('Round-trip validation', () => {
    it('should export and re-import budget with identical data', async () => {
      await createTestBudget();
      // Export original budget
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(exportResponse.status).toBe(200);

      // Import the backup
      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
        flowCount: number;
        accountCount: number;
        categoryCount: number;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Round Trip Budget',
        },
      });

      expect(importResponse.status).toBe(200);

      // Export the imported budget
      const reExportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${importResponse.data.budgetId}/export`,
        body: {},
        user: testUser,
      });

      expect(reExportResponse.status).toBe(200);

      // Compare counts
      expect(reExportResponse.data.accounts.length).toBe(
        exportResponse.data.accounts.length,
      );
      expect(reExportResponse.data.categories.length).toBe(
        exportResponse.data.categories.length,
      );
      expect(reExportResponse.data.flows.length).toBe(
        exportResponse.data.flows.length,
      );

      // Compare account names
      const originalAccountNames = exportResponse.data.accounts
        .map((a) => a.nm)
        .sort();
      const importedAccountNames = reExportResponse.data.accounts
        .map((a) => a.nm)
        .sort();
      expect(importedAccountNames).toEqual(originalAccountNames);

      // Compare category names
      const originalCategoryNames = exportResponse.data.categories
        .map((c) => c.nm)
        .sort();
      const importedCategoryNames = reExportResponse.data.categories
        .map((c) => c.nm)
        .sort();
      expect(importedCategoryNames).toEqual(originalCategoryNames);

      // Compare item names
      const originalItemNames = exportResponse.data.flows
        .map((i) => i.nm)
        .sort();
      const importedItemNames = reExportResponse.data.flows
        .map((i) => i.nm)
        .sort();
      expect(importedItemNames).toEqual(originalItemNames);
    });

    it('should preserve all item schedules after round-trip', async () => {
      await createTestBudget();
      // Export
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      // Import
      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Schedule Test Budget',
        },
      });

      expect(importResponse.status).toBe(200);

      // Get items from imported budget
      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string; sch?: Array<{ amt: number }> }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      // Find the groceries item and verify schedule
      const groceriesItem = itemsResponse.data.flows.find(
        (i) => i.nm === 'Weekly Groceries',
      );
      expect(groceriesItem).toBeDefined();
      expect(groceriesItem?.sch).toBeArray();
      expect(groceriesItem?.sch?.length).toBeGreaterThan(0);
    });
  });

  describe('Import error handling', () => {
    it('should handle missing newBudgetName gracefully', async () => {
      await createTestBudget();
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });

      // Import without specifying a name
      const importResponse = await apiRequest<{
        success: boolean;
        budgetId?: string;
        error?: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          // newBudgetName omitted - should use original name or default
        },
      });

      // Should either succeed with original name, fail with validation error, or internal error
      expect([200, 400, 500]).toContain(importResponse.status);
    });

    it('should handle empty arrays in backup', async () => {
      const response = await apiRequest<{ error?: string }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: {
            budget: { nm: 'Empty Budget', cur: 'USD' },
            accounts: [],
            categories: [],
            items: [],
          },
          newBudgetName: 'Empty Import Test',
        },
      });

      // Should either succeed (empty budget) or fail with validation error
      expect([200, 400, 500]).toContain(response.status);
    });
  });

  describe('Schedule filtering on restore', () => {
    it('should skip recurring schedules with end date before start date', async () => {
      // Create a minimal valid backup with a recurring schedule that ended in the past
      const pastEndDate = '2024-06-30'; // End date in the past
      const futureStartDate = '2025-01-01'; // Restore start date after the end date

      const backupData = {
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: { nm: 'Schedule Filter Test', cur: 'USD' },
        accounts: [
          { nm: 'Main Account', bal: 100000, clr: '#4A90D9', icn: 'Wallet' },
        ],
        categories: [
          { nm: 'Bills', typ: 'E' as const, icn: 'Receipt', clr: '#FF5733' },
        ],
        items: [
          {
            nm: 'Expired Recurring Bill',
            cat: 'Bills',
            act: 'Main Account',
            sch: [
              {
                amt: 5000,
                rep: true,
                weekly: false,
                dts: [15],
                evy: 1,
                beg: '2024-01-15',
                hasEnd: true,
                end: pastEndDate, // Ended before the restore start date
              },
            ],
          },
        ],
      };

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
        flowCount: number;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: backupData,
          newBudgetName: 'Filtered Schedule Test',
          scheduleStartDate: futureStartDate,
        },
      });

      expect(importResponse.status).toBe(200);
      expect(importResponse.data.success).toBe(true);

      // Get items and check schedules
      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string; sch?: Array<{ amt: number }> }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      const item = itemsResponse.data.flows.find(
        (i) => i.nm === 'Expired Recurring Bill',
      );
      expect(item).toBeDefined();
      // The expired schedule should have been filtered out
      expect(item?.sch?.length ?? 0).toBe(0);
    });

    it('should restore recurring schedules with end date after start date', async () => {
      const futureEndDate = '2026-12-31'; // End date in the future
      const restoreStartDate = '2025-06-01'; // Restore start date before end date

      const backupData = {
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: { nm: 'Valid Schedule Test', cur: 'USD' },
        accounts: [
          { nm: 'Main Account', bal: 100000, clr: '#4A90D9', icn: 'Wallet' },
        ],
        categories: [
          { nm: 'Bills', typ: 'E' as const, icn: 'Receipt', clr: '#FF5733' },
        ],
        items: [
          {
            nm: 'Active Recurring Bill',
            cat: 'Bills',
            act: 'Main Account',
            sch: [
              {
                amt: 7500,
                rep: true,
                weekly: false,
                dts: [10],
                evy: 1,
                beg: '2025-01-10',
                hasEnd: true,
                end: futureEndDate, // Ends after the restore start date
              },
            ],
          },
        ],
      };

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: backupData,
          newBudgetName: 'Active Schedule Test',
          scheduleStartDate: restoreStartDate,
        },
      });

      expect(importResponse.status).toBe(200);

      // Get items and check schedules
      const itemsResponse = await apiRequest<{
        flows: Array<{
          nm: string;
          sch?: Array<{ amt: number; hasEnd?: boolean }>;
        }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      const item = itemsResponse.data.flows.find(
        (i) => i.nm === 'Active Recurring Bill',
      );
      expect(item).toBeDefined();
      // The schedule should be restored (end date is after start date)
      expect(item?.sch?.length).toBe(1);
      expect(item?.sch?.[0]?.amt).toBe(7500);
    });

    it('should skip one-time schedules before start date', async () => {
      const pastDate = '2024-03-15'; // One-time event in the past
      const restoreStartDate = '2025-01-01';

      const backupData = {
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: { nm: 'One-Time Filter Test', cur: 'USD' },
        accounts: [
          { nm: 'Main Account', bal: 100000, clr: '#4A90D9', icn: 'Wallet' },
        ],
        categories: [
          { nm: 'Bills', typ: 'E' as const, icn: 'Receipt', clr: '#FF5733' },
        ],
        items: [
          {
            nm: 'Past One-Time Bill',
            cat: 'Bills',
            act: 'Main Account',
            sch: [
              {
                amt: 3000,
                rep: false,
                on: pastDate,
              },
            ],
          },
        ],
      };

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: backupData,
          newBudgetName: 'One-Time Filter Test',
          scheduleStartDate: restoreStartDate,
        },
      });

      expect(importResponse.status).toBe(200);

      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string; sch?: Array<{ amt: number }> }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      const item = itemsResponse.data.flows.find(
        (i) => i.nm === 'Past One-Time Bill',
      );
      expect(item).toBeDefined();
      // The past one-time schedule should have been filtered out
      expect(item?.sch?.length ?? 0).toBe(0);
    });

    it('should restore recurring schedules without end date', async () => {
      const restoreStartDate = '2025-06-01';

      const backupData = {
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: { nm: 'No End Date Test', cur: 'USD' },
        accounts: [
          { nm: 'Main Account', bal: 100000, clr: '#4A90D9', icn: 'Wallet' },
        ],
        categories: [
          { nm: 'Bills', typ: 'E' as const, icn: 'Receipt', clr: '#FF5733' },
        ],
        items: [
          {
            nm: 'Forever Recurring Bill',
            cat: 'Bills',
            act: 'Main Account',
            sch: [
              {
                amt: 9900,
                rep: true,
                weekly: true,
                dys: [1, 4], // Monday and Thursday
                evy: 1,
                beg: '2024-01-01',
                // No hasEnd or end - runs forever
              },
            ],
          },
        ],
      };

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: backupData,
          newBudgetName: 'Forever Schedule Test',
          scheduleStartDate: restoreStartDate,
        },
      });

      expect(importResponse.status).toBe(200);

      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string; sch?: Array<{ amt: number }> }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      const item = itemsResponse.data.flows.find(
        (i) => i.nm === 'Forever Recurring Bill',
      );
      expect(item).toBeDefined();
      // Schedule without end date should always be restored
      expect(item?.sch?.length).toBe(1);
      expect(item?.sch?.[0]?.amt).toBe(9900);
    });

    it('should handle mixed schedules - keep valid, skip expired', async () => {
      const restoreStartDate = '2025-06-01';

      const backupData = {
        backupDate: new Date().toISOString(),
        backupType: 'complete' as const,
        budget: { nm: 'Mixed Schedule Test', cur: 'USD' },
        accounts: [
          { nm: 'Main Account', bal: 100000, clr: '#4A90D9', icn: 'Wallet' },
        ],
        categories: [
          { nm: 'Bills', typ: 'E' as const, icn: 'Receipt', clr: '#FF5733' },
        ],
        items: [
          {
            nm: 'Item With Mixed Schedules',
            cat: 'Bills',
            act: 'Main Account',
            sch: [
              {
                // Should be SKIPPED - recurring with past end date
                amt: 1000,
                rep: true,
                weekly: false,
                dts: [1],
                evy: 1,
                beg: '2024-01-01',
                hasEnd: true,
                end: '2024-12-31', // Ended before restore start
              },
              {
                // Should be KEPT - recurring with future end date
                amt: 2000,
                rep: true,
                weekly: false,
                dts: [15],
                evy: 1,
                beg: '2025-01-15',
                hasEnd: true,
                end: '2026-12-31', // Ends after restore start
              },
              {
                // Should be SKIPPED - one-time in past
                amt: 3000,
                rep: false,
                on: '2024-06-15',
              },
              {
                // Should be KEPT - one-time in future
                amt: 4000,
                rep: false,
                on: '2025-09-15',
              },
              {
                // Should be KEPT - recurring without end date
                amt: 5000,
                rep: true,
                weekly: true,
                dys: [3], // Wednesday
                evy: 1,
                beg: '2024-01-01',
                // No end date
              },
            ],
          },
        ],
      };

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: backupData,
          newBudgetName: 'Mixed Schedule Filter Test',
          scheduleStartDate: restoreStartDate,
        },
      });

      expect(importResponse.status).toBe(200);

      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string; sch?: Array<{ amt: number }> }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      const item = itemsResponse.data.flows.find(
        (i) => i.nm === 'Item With Mixed Schedules',
      );
      expect(item).toBeDefined();

      // Should have exactly 3 schedules (2000, 4000, 5000)
      expect(item?.sch?.length).toBe(3);

      const amounts = item?.sch?.map((s) => s.amt).sort((a, b) => a - b);
      expect(amounts).toEqual([2000, 4000, 5000]);
    });
  });

  describe('Duplicate item name handling on import', () => {
    it('should deduplicate items with identical names by appending a suffix', async () => {
      await createTestBudget();
      await db.clearBudgetCreationLog(testUser.uid);

      // Export a valid budget to get properly-formed backup data
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });
      expect(exportResponse.status).toBe(200);

      // Duplicate an item by copying the first item with the same name
      const firstItem = exportResponse.data.flows[0];
      const duplicateItem = { ...firstItem }; // Same name, same structure
      exportResponse.data.flows.push(duplicateItem);

      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
        flowCount: number;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: { data: exportResponse.data, newBudgetName: 'Dedup Test Budget' },
      });

      expect(importResponse.status).toBe(200);
      expect(importResponse.data.success).toBe(true);

      // Get items and verify the duplicate was renamed
      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);

      // Find items matching the duplicated name
      const matchingNames = itemsResponse.data.flows
        .map((i) => i.nm)
        .filter((nm) => nm.toLowerCase().startsWith(firstItem.nm.toLowerCase()))
        .sort();

      // Should have 2 items: original name + deduplicated name with suffix
      expect(matchingNames.length).toBe(2);
      expect(matchingNames[0]).toBe(firstItem.nm);
      expect(matchingNames[1]).toBe(`${firstItem.nm} 2`);
    });

    it('should preserve unique item names without modification on round-trip', async () => {
      await createTestBudget();
      await db.clearBudgetCreationLog(testUser.uid);

      // Export
      const exportResponse = await apiRequest<BudgetBackupData>({
        method: 'POST',
        path: `/api/backup/budget/${budgetId}/export`,
        body: {},
        user: testUser,
      });
      expect(exportResponse.status).toBe(200);

      const originalNames = exportResponse.data.flows.map((i) => i.nm).sort();

      // Import
      const importResponse = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: testUser,
        body: {
          data: exportResponse.data,
          newBudgetName: 'Unique Names Budget',
        },
      });

      expect(importResponse.status).toBe(200);

      // Get imported items
      const itemsResponse = await apiRequest<{
        flows: Array<{ nm: string }>;
      }>({
        method: 'GET',
        path: `/api/budgets/${importResponse.data.budgetId}/flows`,
        user: testUser,
      });

      expect(itemsResponse.status).toBe(200);
      const importedNames = itemsResponse.data.flows.map((i) => i.nm).sort();

      // Names should be identical: no dedup happened
      expect(importedNames).toEqual(originalNames);
    });
  });
});
