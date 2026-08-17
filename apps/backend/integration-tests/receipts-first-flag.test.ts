#!/usr/bin/env bun
/**
 * Receipt-based budgeting slice 1 (plan 2026-08-06): the receipts_first mode
 * flag and the welcomeComplete settings read path, end to end against the
 * real API + database.
 *
 * Covers the slice's planned proofs:
 * 1. The settings schema is idempotent: re-applying the migration that owns
 *    `v_settings` changes nothing and breaks nothing. Migration 123 wrote it;
 *    migration 141 rewrote it (Bring Your Own AI removed the column 123's
 *    view selected), so 141 is the definition that can be re-applied on a
 *    fully migrated database, and it is the one re-run here.
 * 2. Settings round-trip: welcomeComplete reads false for a fresh user and
 *    true after POST /api/onboarding/complete-welcome (the write path
 *    existed since migration 005; the read path is new).
 * 3. Budget create/list/read/bootstrap carry receiptsFirst, set only at
 *    creation; the update path can never flip it (D2).
 * 4. Backup round-trip: export carries receiptsFirst and restore creates a
 *    receipts-first budget (restore is a creation entry point; without this
 *    the flag was unrecoverable, since no update path can ever set it).
 * 5. RLS untouched: the flag changes nothing about who can see or touch a
 *    budget.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { setUsernameForTestUser, apiRequest, db } from './utils/test-helpers';

interface BudgetResponse {
  id: string;
  nm: string;
  receiptsFirst?: boolean;
  ver?: number;
  [key: string]: unknown;
}

describe('Receipts-first flag + welcomeComplete read path (slice 1)', () => {
  let owner: TestUser;
  let outsider: TestUser;
  let receiptsFirstBudgetId: string;
  let classicBudgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    owner = await createTestUser({
      email: 'receipts-first-owner@test.com',
      displayName: 'Receipts First Owner',
    });
    outsider = await createTestUser({
      email: 'receipts-first-outsider@test.com',
      displayName: 'Receipts First Outsider',
    });
    // Creates the PostgreSQL users (and their user_settings rows)
    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(outsider);
    await db.clearBudgetCreationLog(owner.uid);
    await db.clearBudgetCreationLog(outsider.uid);
  });

  afterAll(async () => {
    await db.close();
    await cleanupTestUsers([owner, outsider]);
  });

  describe('settings schema idempotency (migration 123, rewritten by 141)', () => {
    it('re-applies cleanly on an already-migrated database', async () => {
      // migrate-local applied it once; each of these is a fresh re-run.
      // Migration 123's own view text names `use_integrated_ai`, which 141
      // dropped, so 123 itself can no longer be re-applied past 141; the
      // idempotency claim now belongs to 141, which owns v_settings.
      await db.applyMigrationFile('141_remove_bring_your_own_ai.sql');
      await db.applyMigrationFile('141_remove_bring_your_own_ai.sql');
      // Schema still serves the API after the re-runs.
      const settings = await apiRequest<{ welcomeComplete?: boolean }>({
        method: 'GET',
        path: '/api/users/settings',
        user: owner,
      });
      expect(settings.status).toBe(200);
      expect(typeof settings.data.welcomeComplete).toBe('boolean');
    });
  });

  describe('welcomeComplete settings round-trip (D4 foundation)', () => {
    it('reads false for a fresh user, true after complete-welcome', async () => {
      const before = await apiRequest<{ welcomeComplete?: boolean }>({
        method: 'GET',
        path: '/api/users/settings',
        user: owner,
      });
      expect(before.status).toBe(200);
      expect(before.data.welcomeComplete).toBe(false);

      const complete = await apiRequest<{ success: boolean }>({
        method: 'POST',
        path: '/api/onboarding/complete-welcome',
        user: owner,
      });
      expect(complete.status).toBe(200);
      expect(complete.data.success).toBe(true);

      const after = await apiRequest<{ welcomeComplete?: boolean }>({
        method: 'GET',
        path: '/api/users/settings',
        user: owner,
      });
      expect(after.data.welcomeComplete).toBe(true);
    });

    it('surfaces welcomeComplete through the app bootstrap settings', async () => {
      const bootstrap = await apiRequest<{
        settings: { welcomeComplete?: boolean };
      }>({
        method: 'GET',
        path: '/api/users/bootstrap',
        user: owner,
      });
      expect(bootstrap.status).toBe(200);
      expect(bootstrap.data.settings.welcomeComplete).toBe(true);
    });
  });

  describe('receiptsFirst on create/list/read/bootstrap (D2)', () => {
    it('creates a receipts-first budget and returns the flag', async () => {
      const response = await apiRequest<BudgetResponse>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Receipts Budget', receiptsFirst: true },
      });
      expect(response.status).toBe(201);
      expect(response.data.receiptsFirst).toBe(true);
      receiptsFirstBudgetId = response.data.id;
    });

    it('creates a classic budget with no receiptsFirst key (unchanged wire shape)', async () => {
      const response = await apiRequest<BudgetResponse>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Classic Budget' },
      });
      expect(response.status).toBe(201);
      expect('receiptsFirst' in response.data).toBe(false);
      classicBudgetId = response.data.id;
    });

    it('returns the flag from the budget list', async () => {
      const response = await apiRequest<{ budgets: BudgetResponse[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: owner,
      });
      expect(response.status).toBe(200);
      const receiptsBudget = response.data.budgets.find(
        (b) => b.id === receiptsFirstBudgetId,
      );
      const classicBudget = response.data.budgets.find(
        (b) => b.id === classicBudgetId,
      );
      expect(receiptsBudget?.receiptsFirst).toBe(true);
      expect(classicBudget).toBeDefined();
      expect('receiptsFirst' in (classicBudget ?? {})).toBe(false);
    });

    it('returns the flag from the single-budget read', async () => {
      const response = await apiRequest<BudgetResponse>({
        method: 'GET',
        path: `/api/budgets/${receiptsFirstBudgetId}`,
        user: owner,
      });
      expect(response.status).toBe(200);
      // Persisted in the row, not echoed from the request: this is a fresh
      // read of what the INSERT stored.
      expect(response.data.receiptsFirst).toBe(true);
    });

    it('returns the flag from the budget bootstrap', async () => {
      const response = await apiRequest<{ budget: BudgetResponse }>({
        method: 'GET',
        path: `/api/budgets/${receiptsFirstBudgetId}/bootstrap`,
        user: owner,
      });
      expect(response.status).toBe(200);
      expect(response.data.budget.receiptsFirst).toBe(true);
    });
  });

  describe('the update path can never flip the flag (D2)', () => {
    it('strips receiptsFirst from updates to a classic budget', async () => {
      const response = await apiRequest<BudgetResponse>({
        method: 'PATCH',
        path: `/api/budgets/${classicBudgetId}`,
        user: owner,
        body: { nm: 'Classic Renamed', receiptsFirst: true },
      });
      expect(response.status).toBe(200);
      expect(response.data.nm).toBe('Classic Renamed');
      expect('receiptsFirst' in response.data).toBe(false);

      // And the flag did not sneak into the row.
      const read = await apiRequest<BudgetResponse>({
        method: 'GET',
        path: `/api/budgets/${classicBudgetId}`,
        user: owner,
      });
      expect('receiptsFirst' in read.data).toBe(false);
    });

    it('keeps the flag on a receipts-first budget through an update', async () => {
      const response = await apiRequest<BudgetResponse>({
        method: 'PATCH',
        path: `/api/budgets/${receiptsFirstBudgetId}`,
        user: owner,
        body: { nm: 'Receipts Renamed' },
      });
      expect(response.status).toBe(200);
      const read = await apiRequest<BudgetResponse>({
        method: 'GET',
        path: `/api/budgets/${receiptsFirstBudgetId}`,
        user: owner,
      });
      expect(read.data.nm).toBe('Receipts Renamed');
      expect(read.data.receiptsFirst).toBe(true);
    });
  });

  describe('backup round-trip preserves the mode (D2: restore is a creation entry point)', () => {
    it('exports receiptsFirst and restores a receipts-first budget as receipts-first', async () => {
      // Build the receipts-first budget out far enough to satisfy the backup
      // format (min one account, one category; flows need a schedule).
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${receiptsFirstBudgetId}/accounts`,
        user: owner,
        body: { nm: 'Wallet', bal: 10000, sort: 1, icn: 'Wallet' },
      });
      expect(accountRes.status).toBe(201);
      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${receiptsFirstBudgetId}/categories`,
        user: owner,
        body: { nm: 'Groceries', typ: 'E', sort: 1, icn: 'ShoppingCart' },
      });
      expect(categoryRes.status).toBe(201);
      const flowRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${receiptsFirstBudgetId}/flows`,
        user: owner,
        body: {
          nm: 'Weekly Groceries',
          cat: categoryRes.data.id,
          act: accountRes.data.id,
          sort: 1,
          sch: [
            {
              amt: 15000,
              rep: true,
              weekly: false,
              dts: [1],
              beg: new Date().toISOString().split('T')[0],
            },
          ],
        },
      });
      expect(flowRes.status).toBe(201);

      // Export: the backup file carries the mode.
      const exportRes = await apiRequest<{
        budget: { nm: string; receiptsFirst?: boolean };
      }>({
        method: 'POST',
        path: `/api/backup/budget/${receiptsFirstBudgetId}/export`,
        user: owner,
        body: {},
      });
      expect(exportRes.status).toBe(200);
      expect(exportRes.data.budget.receiptsFirst).toBe(true);

      // Restore: the new budget is receipts-first, read back from its row.
      const restoreRes = await apiRequest<{
        success: boolean;
        budgetId: string;
      }>({
        method: 'POST',
        path: '/api/backup/budget',
        user: owner,
        body: { data: exportRes.data, newBudgetName: 'Restored Receipts' },
      });
      expect(restoreRes.status).toBe(200);
      expect(restoreRes.data.success).toBe(true);
      expect(restoreRes.data.budgetId).not.toBe(receiptsFirstBudgetId);

      const restored = await apiRequest<BudgetResponse>({
        method: 'GET',
        path: `/api/budgets/${restoreRes.data.budgetId}`,
        user: owner,
      });
      expect(restored.status).toBe(200);
      expect(restored.data.receiptsFirst).toBe(true);
    });

    it('keeps classic backup files free of the flag', async () => {
      const exportRes = await apiRequest<{
        budget: { nm: string; receiptsFirst?: boolean };
      }>({
        method: 'POST',
        path: `/api/backup/budget/${classicBudgetId}/export`,
        user: owner,
        body: {},
      });
      expect(exportRes.status).toBe(200);
      expect('receiptsFirst' in exportRes.data.budget).toBe(false);
    });
  });

  describe('RLS untouched by the flag', () => {
    it('denies an outsider the receipts-first budget (read)', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${receiptsFirstBudgetId}`,
        user: outsider,
      });
      expect(response.status).toBe(403);
    });

    it('denies an outsider the receipts-first budget (update)', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${receiptsFirstBudgetId}`,
        user: outsider,
        body: { nm: 'Hacked' },
      });
      expect(response.status).toBe(403);
    });

    it('keeps the receipts-first budget out of an outsider budget list', async () => {
      const response = await apiRequest<{ budgets: BudgetResponse[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: outsider,
      });
      expect(response.status).toBe(200);
      expect(
        response.data.budgets.some((b) => b.id === receiptsFirstBudgetId),
      ).toBe(false);
    });
  });
});
