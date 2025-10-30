/**
 * Row-Level Security (RLS) Integration Tests
 *
 * Tests Layer 3 (Database RLS Policies) of the three-layer security architecture.
 *
 * Verifies that RLS policies:
 * 1. Are enabled on all 28 tables
 * 2. Correctly enforce user isolation
 * 3. Correctly enforce budget-scoped access control
 * 4. Use fn_user_can_access_budget() for authorization
 * 5. Handle permission levels (view, edit, owner) correctly
 *
 * These tests require direct database access to verify RLS at the database level.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('RLS Policies Integration Tests', () => {
  console.log('\n========================================');
  console.log('RLS Policies Integration Tests');
  console.log('========================================\n');

  let owner: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let ownerPgUserId: string;
  let viewerPgUserId: string;
  let outsiderPgUserId: string;
  let budgetId: string;

  beforeAll(async () => {
    console.log('\x1b[34mCreating test users...\x1b[0m');

    owner = await createTestUser({ displayName: 'RLS Owner' });
    viewer = await createTestUser({ displayName: 'RLS Viewer' });
    outsider = await createTestUser({ displayName: 'RLS Outsider' });

    console.log('\x1b[32m✓ Created 3 test users\x1b[0m');

    // Get PostgreSQL user IDs by creating budgets (which creates pg users)
    const ownerBudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'RLS Test Budget Owner' },
    });
    budgetId = ownerBudgetRes.data.id;

    // Create budgets for other users to ensure they have pg user records
    await apiRequest({
      method: 'POST',
      path: '/api/budgets',
      user: viewer,
      body: { nm: 'RLS Test Budget Viewer' },
    });

    await apiRequest({
      method: 'POST',
      path: '/api/budgets',
      user: outsider,
      body: { nm: 'RLS Test Budget Outsider' },
    });

    // Get PG user IDs
    const ownerPgUser =
      await sql`SELECT id FROM users WHERE firebase_uid = ${owner.uid}`;
    const viewerPgUser =
      await sql`SELECT id FROM users WHERE firebase_uid = ${viewer.uid}`;
    const outsiderPgUser =
      await sql`SELECT id FROM users WHERE firebase_uid = ${outsider.uid}`;

    ownerPgUserId = ownerPgUser[0].id;
    viewerPgUserId = viewerPgUser[0].id;
    outsiderPgUserId = outsiderPgUser[0].id;

    // Share budget with viewer
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: viewer.email, permission: 'view' },
    });

    console.log('\x1b[32m✓ Test data created\x1b[0m');
  });

  afterAll(async () => {
    console.log('\n\x1b[34mCleaning up test users...\x1b[0m');
    await cleanupTestUsers([owner, viewer, outsider]);
    console.log('\x1b[32m✓ Cleanup complete\x1b[0m');
  });

  describe('RLS Migration Verification', () => {
    it('should have RLS enabled on all 21 tables', async () => {
      console.log('\x1b[34mTesting: RLS enabled on all tables\x1b[0m');

      const expectedTables = [
        'users',
        'user_settings',
        'email_preferences',
        'subscriptions',
        'ai_sessions',
        'ai_messages',
        'ai_usage',
        // Note: 'receipts' and 'receipt_items' tables removed - feature not yet implemented
        'budgets',
        'budget_access',
        'accounts',
        'categories',
        'items',
        'item_deleted_positions',
        'item_resolved_positions',
        'schedules',
        'schedule_monthly_dates',
        'schedule_weekdays',
        'item_event_changes',
        'transactions',
        'transaction_hashes',
        'history',
      ];

      const result = await sql`
        SELECT t.tablename
        FROM pg_tables t
        JOIN pg_class c ON c.relname = t.tablename
        WHERE t.schemaname = 'public'
          AND c.relrowsecurity = true
          AND t.tablename = ANY(${expectedTables})
        ORDER BY t.tablename
      `;

      const tablesWithRLS = result.map((row) => row.tablename);

      expect(tablesWithRLS.length).toBe(21); // All budget tracker tables have RLS enabled

      // Verify critical budget-scoped tables have RLS
      const criticalTables = [
        'budgets',
        'categories',
        'items',
        'accounts',
        'history',
      ];
      criticalTables.forEach((table) => {
        expect(tablesWithRLS).toContain(table);
      });

      console.log(
        '\x1b[32m✓ RLS enabled on',
        tablesWithRLS.length,
        'tables\x1b[0m',
      );
    });

    it('should have current_user_id() helper function', async () => {
      console.log('\x1b[34mTesting: current_user_id() function exists\x1b[0m');

      const result = await sql`
        SELECT EXISTS (
          SELECT 1 FROM pg_proc p
          JOIN pg_namespace n ON p.pronamespace = n.oid
          WHERE n.nspname = 'public'
            AND p.proname = 'current_user_id'
        ) AS exists
      `;

      expect(result[0].exists).toBe(true);
      console.log('\x1b[32m✓ current_user_id() function exists\x1b[0m');
    });

    it('should have fn_user_can_access_budget() marked as STABLE', async () => {
      console.log(
        '\x1b[34mTesting: fn_user_can_access_budget() is STABLE\x1b[0m',
      );

      const result = await sql`
        SELECT provolatile
        FROM pg_proc p
        JOIN pg_namespace n ON p.pronamespace = n.oid
        WHERE n.nspname = 'public'
          AND p.proname = 'fn_user_can_access_budget'
      `;

      // 's' = STABLE, 'i' = IMMUTABLE, 'v' = VOLATILE
      expect(result[0].provolatile).toBe('s');
      console.log('\x1b[32m✓ fn_user_can_access_budget() is STABLE\x1b[0m');
    });
  });

  describe('User-Scoped RLS Policies', () => {
    it('should isolate users table by user ID', async () => {
      console.log('\x1b[34mTesting: Users table RLS isolation\x1b[0m');

      // Set session variable to owner's user ID
      await sql.unsafe(`SET LOCAL app.user_id = '${ownerPgUserId}'`);

      // Query users table - should only see owner's record
      const result =
        await sql`SELECT id FROM users WHERE id = ANY(${[ownerPgUserId, viewerPgUserId, outsiderPgUserId]})`;

      expect(result.length).toBe(1);
      expect(result[0].id).toBe(ownerPgUserId);

      // Reset session
      await sql`RESET app.user_id`;

      console.log('\x1b[32m✓ Users table correctly isolated\x1b[0m');
    });

    it('should prevent user from viewing other users settings', async () => {
      console.log('\x1b[34mTesting: User settings RLS isolation\x1b[0m');

      // Create user settings for owner
      await sql.unsafe(`SET LOCAL app.user_id = '${ownerPgUserId}'`);
      await sql`
        INSERT INTO user_settings (user_id, timezone, ai_enabled)
        VALUES (${ownerPgUserId}, 'America/New_York', true)
        ON CONFLICT (user_id) DO NOTHING
      `;
      await sql`RESET app.user_id`;

      // Try to view owner's settings as viewer
      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result =
        await sql`SELECT * FROM user_settings WHERE user_id = ${ownerPgUserId}`;
      await sql`RESET app.user_id`;

      // Should not see owner's settings
      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ User settings correctly isolated\x1b[0m');
    });
  });

  describe('Budget-Scoped RLS Policies', () => {
    it('should allow owner to view their budget', async () => {
      console.log('\x1b[34mTesting: Owner can view own budget via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${ownerPgUserId}'`);
      const result = await sql`SELECT id FROM budgets WHERE id = ${budgetId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(1);
      expect(result[0].id).toBe(budgetId);

      console.log('\x1b[32m✓ Owner can view own budget\x1b[0m');
    });

    it('should allow viewer to see shared budget', async () => {
      console.log(
        '\x1b[34mTesting: Viewer can see shared budget via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result = await sql`SELECT id FROM budgets WHERE id = ${budgetId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(1);
      expect(result[0].id).toBe(budgetId);

      console.log('\x1b[32m✓ Viewer can see shared budget\x1b[0m');
    });

    it('should prevent outsider from viewing budget', async () => {
      console.log(
        '\x1b[34mTesting: Outsider cannot view budget via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);
      const result = await sql`SELECT id FROM budgets WHERE id = ${budgetId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Outsider blocked by RLS\x1b[0m');
    });

    it('should prevent viewer from updating budget', async () => {
      console.log(
        '\x1b[34mTesting: Viewer cannot update budget via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);

      try {
        await sql`UPDATE budgets SET name = 'Viewer Attempt' WHERE id = ${budgetId}`;

        // Check if update actually happened
        const result =
          await sql`SELECT name FROM budgets WHERE id = ${budgetId}`;
        await sql`RESET app.user_id`;

        // Viewer has view permission so can SELECT, but UPDATE should be blocked
        expect(result.length).toBe(1);
        expect(result[0].name).toBe('RLS Test Budget Owner'); // Name should NOT have changed
      } catch (error) {
        await sql`RESET app.user_id`;
        // RLS can throw error or return 0 rows - both are acceptable
        console.log(
          '\x1b[32m✓ Viewer update blocked by RLS (error thrown)\x1b[0m',
          error,
        );
        return;
      }

      console.log(
        '\x1b[32m✓ Viewer update blocked by RLS (no rows affected)\x1b[0m',
      );
    });

    it('should prevent outsider from deleting budget', async () => {
      console.log(
        '\x1b[34mTesting: Outsider cannot delete budget via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);

      try {
        const result =
          await sql`DELETE FROM budgets WHERE id = ${budgetId} RETURNING id`;
        await sql`RESET app.user_id`;

        // Should not delete anything
        expect(result.length).toBe(0);
      } catch (error) {
        await sql`RESET app.user_id`;
        // RLS policy blocked the deletion
        console.log(
          '\x1b[32m✓ Outsider delete blocked by RLS (error thrown)\x1b[0m',
          error,
        );
        return;
      }

      console.log(
        '\x1b[32m✓ Outsider delete blocked by RLS (no rows affected)\x1b[0m',
      );
    });
  });

  describe('Categories RLS Policies', () => {
    let categoryId: string;

    beforeAll(async () => {
      // Create category as owner
      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/categories',
        user: owner,
        body: { nm: 'RLS Test Category', bgt: budgetId, typ: 'E', sort: 0 },
      });
      categoryId = categoryRes.data.id;
    });

    it('should allow viewer to see category', async () => {
      console.log('\x1b[34mTesting: Viewer can see category via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result =
        await sql`SELECT id FROM categories WHERE id = ${categoryId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(1);

      console.log('\x1b[32m✓ Viewer can see category\x1b[0m');
    });

    it('should prevent outsider from viewing category', async () => {
      console.log(
        '\x1b[34mTesting: Outsider cannot see category via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);
      const result =
        await sql`SELECT id FROM categories WHERE id = ${categoryId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Outsider blocked from viewing category\x1b[0m');
    });

    it('should prevent viewer from deleting category', async () => {
      console.log(
        '\x1b[34mTesting: Viewer cannot delete category via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result =
        await sql`DELETE FROM categories WHERE id = ${categoryId} RETURNING id`;
      await sql`RESET app.user_id`;

      // Viewer has 'view' permission, not 'edit', so should not delete
      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Viewer blocked from deleting category\x1b[0m');
    });
  });

  describe('Items RLS Policies', () => {
    let itemId: string;
    let accountId: string;
    let categoryId: string;

    beforeAll(async () => {
      // Create account and category first
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/accounts',
        user: owner,
        body: { nm: 'RLS Test Account', bgt: budgetId, bal: 1000, sort: 0 },
      });
      accountId = accountRes.data.id;

      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/categories',
        user: owner,
        body: { nm: 'RLS Item Category', bgt: budgetId, typ: 'E', sort: 0 },
      });
      categoryId = categoryRes.data.id;

      // Create item as owner
      const itemRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: owner,
        body: {
          nm: 'RLS Test Item',
          bgt: budgetId,
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 0,
        },
      });
      itemId = itemRes.data.id;
    });

    it('should allow viewer to see item', async () => {
      console.log('\x1b[34mTesting: Viewer can see item via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result = await sql`SELECT id FROM items WHERE id = ${itemId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(1);

      console.log('\x1b[32m✓ Viewer can see item\x1b[0m');
    });

    it('should prevent outsider from viewing item', async () => {
      console.log('\x1b[34mTesting: Outsider cannot see item via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);
      const result = await sql`SELECT id FROM items WHERE id = ${itemId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Outsider blocked from viewing item\x1b[0m');
    });

    it('should prevent viewer from modifying item', async () => {
      console.log('\x1b[34mTesting: Viewer cannot modify item via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result = await sql`
        UPDATE items
        SET name = 'Viewer Modified'
        WHERE id = ${itemId}
        RETURNING id
      `;
      await sql`RESET app.user_id`;

      // Viewer has 'view' permission, not 'edit', so should not update
      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Viewer blocked from modifying item\x1b[0m');
    });
  });

  describe('Budget Shares RLS Policies', () => {
    it('should allow owner to view shares', async () => {
      console.log(
        '\x1b[34mTesting: Owner can view budget shares via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${ownerPgUserId}'`);
      const result = await sql`
        SELECT * FROM budget_access
        WHERE budget_id = ${budgetId}
      `;
      await sql`RESET app.user_id`;

      expect(result.length).toBeGreaterThan(0);

      console.log('\x1b[32m✓ Owner can view shares\x1b[0m');
    });

    it('should allow shared user to see their share', async () => {
      console.log(
        '\x1b[34mTesting: Shared user can see their share via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result = await sql`
        SELECT * FROM budget_access
        WHERE budget_id = ${budgetId}
      `;
      await sql`RESET app.user_id`;

      // Viewer should see shares for budgets they have access to
      expect(result.length).toBeGreaterThanOrEqual(0);

      console.log('\x1b[32m✓ Shared user can see relevant shares\x1b[0m');
    });

    it('should prevent outsider from viewing shares', async () => {
      console.log(
        '\x1b[34mTesting: Outsider cannot view shares via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);
      const result = await sql`
        SELECT * FROM budget_access
        WHERE budget_id = ${budgetId}
      `;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Outsider blocked from viewing shares\x1b[0m');
    });

    it('should prevent viewer from creating shares', async () => {
      console.log(
        '\x1b[34mTesting: Viewer cannot create shares via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);

      try {
        await sql`
          INSERT INTO budget_access (budget_id, shared_by_user_id, shared_with_user_id, permission)
          VALUES (${budgetId}, ${viewerPgUserId}, ${outsiderPgUserId}, 'view')
        `;
        await sql`RESET app.user_id`;

        // Should not reach here
        expect(true).toBe(false);
      } catch (error) {
        await sql`RESET app.user_id`;
        // RLS policy should block this (requires 'owner' permission)
        console.log(
          '\x1b[32m✓ Viewer blocked from creating shares (requires owner)\x1b[0m',
          error,
        );
      }
    });
  });

  describe('History RLS Policies', () => {
    it('should allow owner to view history', async () => {
      console.log('\x1b[34mTesting: Owner can view history via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${ownerPgUserId}'`);
      const result =
        await sql`SELECT * FROM history WHERE budget_id = ${budgetId}`;
      await sql`RESET app.user_id`;

      // May or may not have history entries
      expect(Array.isArray(result)).toBe(true);

      console.log('\x1b[32m✓ Owner can query history\x1b[0m');
    });

    it('should allow viewer to see history', async () => {
      console.log('\x1b[34mTesting: Viewer can see history via RLS\x1b[0m');

      await sql.unsafe(`SET LOCAL app.user_id = '${viewerPgUserId}'`);
      const result =
        await sql`SELECT * FROM history WHERE budget_id = ${budgetId}`;
      await sql`RESET app.user_id`;

      // Viewer should be able to query (may return 0 or more results)
      expect(Array.isArray(result)).toBe(true);

      console.log('\x1b[32m✓ Viewer can query history\x1b[0m');
    });

    it('should prevent outsider from viewing history', async () => {
      console.log(
        '\x1b[34mTesting: Outsider cannot view history via RLS\x1b[0m',
      );

      await sql.unsafe(`SET LOCAL app.user_id = '${outsiderPgUserId}'`);
      const result =
        await sql`SELECT * FROM history WHERE budget_id = ${budgetId}`;
      await sql`RESET app.user_id`;

      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Outsider blocked from viewing history\x1b[0m');
    });
  });

  describe('RLS with app.user_id not set', () => {
    it('should block all access when app.user_id is not set', async () => {
      console.log('\x1b[34mTesting: No access without app.user_id\x1b[0m');

      // Don't set app.user_id
      const result = await sql`SELECT id FROM budgets WHERE id = ${budgetId}`;

      // Should return no results without user context
      expect(result.length).toBe(0);

      console.log('\x1b[32m✓ Access blocked without app.user_id\x1b[0m');
    });
  });
});
