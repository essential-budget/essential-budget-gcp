/**
 * Application-Level Data Filtering Tests
 *
 * Tests that verify all database queries properly filter data by user_id and budget_id.
 * Since RLS has been removed, access control is enforced at the application level through:
 * 1. Middleware (requireAuth, requireBudgetAccess)
 * 2. Explicit WHERE clauses in all SQL queries
 *
 * These tests verify no cross-user or cross-budget data leakage occurs.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { sql } from '../src/db/config';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, acceptBudgetInvite, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Application-Level Data Filtering Tests', () => {

  let user1: TestUser;
  let user2: TestUser;
  let user1PgUserId: string;
  let user2PgUserId: string;
  let user1BudgetId: string;
  let user2BudgetId: string;
  let user1AccountId: string;
  let user2AccountId: string;
  let user1CategoryId: string;
  let user2CategoryId: string;
  let user1ItemId: string;
  let user2ItemId: string;

  beforeAll(async () => {
    // Clean up leftover test users from previous runs
    await db.cleanupTestUsers();


    // Create two users with completely isolated data
    user1 = await createTestUser({ displayName: 'Data Filter User 1' });
    user2 = await createTestUser({ displayName: 'Data Filter User 2' });

    // Set usernames for both users (required before sharing budgets)
    await setUsernameForTestUser(user1);
    await setUsernameForTestUser(user2);

    // Grant premium to user1 for sharing features
    await db.grantPremiumByFirebaseUid(user1.uid);

    // Create budgets for both users
    const user1BudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: user1,
      body: { nm: 'User 1 Budget' },
    });
    user1BudgetId = user1BudgetRes.data.id;

    const user2BudgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: user2,
      body: { nm: 'User 2 Budget' },
    });
    user2BudgetId = user2BudgetRes.data.id;

    // Get PostgreSQL user IDs
    const user1PgUser =
      await sql`SELECT id FROM users WHERE firebase_uid = ${user1.uid}`;
    const user2PgUser =
      await sql`SELECT id FROM users WHERE firebase_uid = ${user2.uid}`;
    user1PgUserId = user1PgUser[0].id;
    user2PgUserId = user2PgUser[0].id;

    // Create accounts for both users
    const user1AccountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user1BudgetId}/accounts`,
      user: user1,
      body: { nm: 'User 1 Account', bal: 1000, sort: 1 },
    });
    user1AccountId = user1AccountRes.data.id;

    const user2AccountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user2BudgetId}/accounts`,
      user: user2,
      body: { nm: 'User 2 Account', bal: 2000, sort: 1 },
    });
    user2AccountId = user2AccountRes.data.id;

    // Create categories for both users
    const user1CategoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user1BudgetId}/categories`,
      user: user1,
      body: { nm: 'User 1 Category', typ: 'E', sort: 1 },
    });
    user1CategoryId = user1CategoryRes.data.id;

    const user2CategoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user2BudgetId}/categories`,
      user: user2,
      body: { nm: 'User 2 Category', typ: 'E', sort: 1 },
    });
    user2CategoryId = user2CategoryRes.data.id;

    // Create items for both users
    const user1ItemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user1BudgetId}/items`,
      user: user1,
      body: {
        nm: 'User 1 Item',
        bgt: user1BudgetId,
        cat: user1CategoryId,
        act: user1AccountId,
        auto: false,
        sort: 1,
      },
    });
    user1ItemId = user1ItemRes.data.id;

    const user2ItemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${user2BudgetId}/items`,
      user: user2,
      body: {
        nm: 'User 2 Item',
        bgt: user2BudgetId,
        cat: user2CategoryId,
        act: user2AccountId,
        auto: false,
        sort: 1,
      },
    });
    user2ItemId = user2ItemRes.data.id;

  });

  afterAll(async () => {
    await cleanupTestUsers([user1, user2]);
    await db.close();
  });

  describe('User Data Isolation', () => {
    it('should only return user-owned budgets from database', async () => {

      // Query budgets table via budget_access join for user1
      const user1Budgets = await sql`
        SELECT b.id FROM budgets b
        JOIN budget_access ba ON b.id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user1PgUserId}
      `;

      // Query budgets table via budget_access join for user2
      const user2Budgets = await sql`
        SELECT b.id FROM budgets b
        JOIN budget_access ba ON b.id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user2PgUserId}
      `;

      // User 1 should only see their budget
      expect(user1Budgets.length).toBeGreaterThan(0);
      expect(user1Budgets.some((b) => b.id === user1BudgetId)).toBe(true);
      expect(user1Budgets.some((b) => b.id === user2BudgetId)).toBe(false);

      // User 2 should only see their budget
      expect(user2Budgets.length).toBeGreaterThan(0);
      expect(user2Budgets.some((b) => b.id === user2BudgetId)).toBe(true);
      expect(user2Budgets.some((b) => b.id === user1BudgetId)).toBe(false);

    });

    it('should only return user-owned accounts from database', async () => {

      // Query accounts via budget_access join
      const user1Accounts = await sql`
        SELECT a.id FROM accounts a
        JOIN budget_access ba ON a.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user1PgUserId}
      `;

      const user2Accounts = await sql`
        SELECT a.id FROM accounts a
        JOIN budget_access ba ON a.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user2PgUserId}
      `;

      // User 1 should only see their account
      expect(user1Accounts.length).toBeGreaterThan(0);
      expect(user1Accounts.some((a) => a.id === user1AccountId)).toBe(true);
      expect(user1Accounts.some((a) => a.id === user2AccountId)).toBe(false);

      // User 2 should only see their account
      expect(user2Accounts.length).toBeGreaterThan(0);
      expect(user2Accounts.some((a) => a.id === user2AccountId)).toBe(true);
      expect(user2Accounts.some((a) => a.id === user1AccountId)).toBe(false);

    });

    it('should only return user-owned categories from database', async () => {

      // Query categories via budget_access join
      const user1Categories = await sql`
        SELECT c.id FROM categories c
        JOIN budget_access ba ON c.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user1PgUserId}
      `;

      const user2Categories = await sql`
        SELECT c.id FROM categories c
        JOIN budget_access ba ON c.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user2PgUserId}
      `;

      // User 1 should only see their category
      expect(user1Categories.length).toBeGreaterThan(0);
      expect(user1Categories.some((c) => c.id === user1CategoryId)).toBe(true);
      expect(user1Categories.some((c) => c.id === user2CategoryId)).toBe(
        false,
      );

      // User 2 should only see their category
      expect(user2Categories.length).toBeGreaterThan(0);
      expect(user2Categories.some((c) => c.id === user2CategoryId)).toBe(true);
      expect(user2Categories.some((c) => c.id === user1CategoryId)).toBe(
        false,
      );

    });

    it('should only return user-owned items from database', async () => {

      // Query items via budget_access join
      const user1Items = await sql`
        SELECT i.id FROM items i
        JOIN budget_access ba ON i.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user1PgUserId}
      `;

      const user2Items = await sql`
        SELECT i.id FROM items i
        JOIN budget_access ba ON i.budget_id = ba.budget_id
        WHERE ba.shared_with_user_id = ${user2PgUserId}
      `;

      // User 1 should only see their item
      expect(user1Items.length).toBeGreaterThan(0);
      expect(user1Items.some((i) => i.id === user1ItemId)).toBe(true);
      expect(user1Items.some((i) => i.id === user2ItemId)).toBe(false);

      // User 2 should only see their item
      expect(user2Items.length).toBeGreaterThan(0);
      expect(user2Items.some((i) => i.id === user2ItemId)).toBe(true);
      expect(user2Items.some((i) => i.id === user1ItemId)).toBe(false);

    });
  });

  describe('Cross-User Data Access Prevention', () => {
    it('should prevent user1 from accessing user2 budget via API', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${user2BudgetId}`,
        user: user1,
      });

      expect(response.status).toBe(403);
    });

    it('should prevent user1 from accessing user2 accounts via API', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${user2BudgetId}/accounts/${user2AccountId}`,
        user: user1,
        body: { nm: 'Hacked Account' },
      });

      // Should be blocked at budget level (403) not account level (404)
      expect(response.status).toBe(403);
    });

    it('should prevent user1 from accessing user2 categories via API', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${user2BudgetId}/categories/${user2CategoryId}`,
        user: user1,
      });

      expect(response.status).toBe(403);
    });

    it('should prevent user1 from accessing user2 items via API', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${user2BudgetId}/items/${user2ItemId}`,
        user: user1,
        body: { nm: 'Hacked Item' },
      });

      expect(response.status).toBe(403);
    });
  });

  describe('Budget Sharing Access Control', () => {
    // Clean up any stale shares before each test to ensure isolation
    beforeEach(async () => {
      await db.removeAllSharesForBudget(user1BudgetId);
    });

    it('should allow shared user to view data but not modify', async () => {

      // User1 shares budget with user2 (view permission)
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${user1BudgetId}/share`,
        user: user1,
        body: { email: user2.email, permission: 'view' },
      });
      expect(shareResponse.status).toBe(201);

      // Accept the invite (required for share to be active)
      const accepted = await acceptBudgetInvite(user2, user1BudgetId);
      expect(accepted).toBe(true);

      // User2 can view user1's budget
      const viewResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${user1BudgetId}`,
        user: user2,
      });
      expect(viewResponse.status).toBe(200);

      // User2 cannot modify user1's budget
      const modifyResponse = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${user1BudgetId}`,
        user: user2,
        body: { nm: 'Modified by User2' },
      });
      expect(modifyResponse.status).toBe(403);

      // Clean up share
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${user1BudgetId}/share/${user2.uid}`,
        user: user1,
      });

    });

    it('should allow editor to modify shared budget data', async () => {

      // User1 shares budget with user2 (edit permission)
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${user1BudgetId}/share`,
        user: user1,
        body: { email: user2.email, permission: 'edit' },
      });
      expect(shareResponse.status).toBe(201);

      // Accept the invite (required for share to be active)
      const accepted = await acceptBudgetInvite(user2, user1BudgetId);
      expect(accepted).toBe(true);

      // User2 can modify user1's account
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${user1BudgetId}/accounts/${user1AccountId}`,
        user: user2,
        body: { nm: 'Modified by Editor' },
      });
      expect(response.status).toBe(200);

      // Clean up share
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${user1BudgetId}/share/${user2.uid}`,
        user: user1,
      });

    });

    it('should revoke access after share is removed', async () => {

      // User1 shares budget with user2
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${user1BudgetId}/share`,
        user: user1,
        body: { email: user2.email, permission: 'view' },
      });
      expect(shareResponse.status).toBe(201);

      // Accept the invite (required for share to be active)
      const accepted = await acceptBudgetInvite(user2, user1BudgetId);
      expect(accepted).toBe(true);

      // User2 can view
      let response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${user1BudgetId}`,
        user: user2,
      });
      expect(response.status).toBe(200);

      // User1 revokes share
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${user1BudgetId}/share/${user2.uid}`,
        user: user1,
      });

      // User2 can no longer view
      response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${user1BudgetId}`,
        user: user2,
      });
      expect(response.status).toBe(403);

    });
  });

  describe('User Settings Isolation', () => {
    it('should isolate user settings by user_id', async () => {

      // Create user settings for both users
      await sql`
        INSERT INTO user_settings (user_id, timezone, ai_enabled)
        VALUES (${user1PgUserId}, 'America/New_York', true)
        ON CONFLICT (user_id) DO UPDATE
        SET timezone = EXCLUDED.timezone, ai_enabled = EXCLUDED.ai_enabled
      `;

      await sql`
        INSERT INTO user_settings (user_id, timezone, ai_enabled)
        VALUES (${user2PgUserId}, 'America/Los_Angeles', false)
        ON CONFLICT (user_id) DO UPDATE
        SET timezone = EXCLUDED.timezone, ai_enabled = EXCLUDED.ai_enabled
      `;

      // Query user1's settings
      const user1Settings =
        await sql`SELECT * FROM user_settings WHERE user_id = ${user1PgUserId}`;

      // Query user2's settings
      const user2Settings =
        await sql`SELECT * FROM user_settings WHERE user_id = ${user2PgUserId}`;

      // Verify isolation
      expect(user1Settings.length).toBe(1);
      expect(user1Settings[0].timezone).toBe('America/New_York');
      expect(user1Settings[0].ai_enabled).toBe(true);

      expect(user2Settings.length).toBe(1);
      expect(user2Settings[0].timezone).toBe('America/Los_Angeles');
      expect(user2Settings[0].ai_enabled).toBe(false);

    });
  });
});
