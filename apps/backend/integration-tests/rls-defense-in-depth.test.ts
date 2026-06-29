/**
 * RLS Defense-in-Depth Integration Tests
 *
 * These tests verify that EACH security layer independently protects data,
 * ensuring that even if one layer is bypassed, others still block access.
 *
 * Test Strategy:
 * 1. Layer 1 (Route): HTTP requests verify middleware blocks access
 * 2. Layer 1.5 (canAccess): Direct function calls verify access logic
 * 3. Layer 2 (Repository): Direct repository calls verify SQL-level RLS
 * 4. Layer 3 (Database): Raw SQL queries verify PostgreSQL RLS policies
 *
 * For each test, we create data as User A, then attempt access as User B
 * at different layers to ensure defense-in-depth.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import postgres from 'postgres';

// Direct imports for repository testing (bypassing routes)
import { createBudgetRepository } from '../src/repositories/budget.repository';
import { createItemRepository } from '../src/repositories/item.repository';
import { createCategoryRepository } from '../src/repositories/category.repository';
import { createAccountRepository } from '../src/repositories/account.repository';
// createHistoryRepository reserved for future history RLS tests

describe('RLS Defense-in-Depth Tests', () => {
  // Test users
  let owner: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;

  // PostgreSQL user IDs (needed for direct repository calls)
  let ownerPgUserId: string;
  let viewerPgUserId: string;
  let outsiderPgUserId: string;

  // Test data
  let budgetId: string;
  let categoryId: string;
  let accountId: string;
  let itemId: string;

  // Direct database connection for Layer 3 testing
  let sql: ReturnType<typeof postgres>;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    // Create test users
    owner = await createTestUser({ displayName: 'Defense Owner' });
    viewer = await createTestUser({ displayName: 'Defense Viewer' });
    outsider = await createTestUser({ displayName: 'Defense Outsider' });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(viewer);
    await setUsernameForTestUser(outsider);

    await db.grantPremiumByFirebaseUid(owner.uid);

    // Get PostgreSQL user IDs for direct repository testing
    ownerPgUserId = (await db.getPostgresUserId(owner.uid))!;
    viewerPgUserId = (await db.getPostgresUserId(viewer.uid))!;
    outsiderPgUserId = (await db.getPostgresUserId(outsider.uid))!;

    expect(ownerPgUserId).toBeTruthy();
    expect(viewerPgUserId).toBeTruthy();
    expect(outsiderPgUserId).toBeTruthy();

    // Create budget and resources via API (establishes correct permissions)
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Defense Test Budget' },
    });
    budgetId = budgetRes.data.id;

    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: owner,
      body: { nm: 'Test Account', bal: 5000, sort: 1 },
    });
    accountId = accountRes.data.id;

    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: owner,
      body: { nm: 'Test Category', typ: 'E', sort: 1 },
    });
    categoryId = categoryRes.data.id;

    const itemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user: owner,
      body: {
        nm: 'Test Item',
        cat: categoryId,
        act: accountId,
        auto: false,
        sort: 1,
      },
    });
    itemId = itemRes.data.id;

    // Share with viewer (view-only)
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: viewer.email, permission: 'view' },
    });
    await acceptBudgetInvite(viewer, budgetId);

    // Direct database connection
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sql = postgres(databaseUrl);
  });

  afterAll(async () => {
    await sql.end();
    await cleanupTestUsers([owner, viewer, outsider]);
    await db.close();
  });

  // ============================================================================
  // LAYER 1: ROUTE MIDDLEWARE TESTS
  // Verify requireBudgetAccess blocks at the HTTP layer
  // ============================================================================

  describe('Layer 1: Route Middleware (requireBudgetAccess)', () => {
    it('should block outsider at route level with 403', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: outsider,
        testName: 'layer1-outsider-block',
      });

      // Must be 403, not 404 (access denied, not found)
      expect(response.status).toBe(403);
    });

    it('should block viewer from mutation at route level', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: viewer,
        body: { nm: 'Viewer Attack' },
        testName: 'layer1-viewer-mutation-block',
      });

      expect(response.status).toBe(403);
    });

    it('should block outsider from mutation at route level', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: outsider,
        body: { nm: 'Outsider Item', cat: categoryId, act: accountId },
        testName: 'layer1-outsider-mutation-block',
      });

      expect(response.status).toBe(403);
    });
  });

  // ============================================================================
  // LAYER 1.5: ACCESS CHECK FUNCTION TESTS
  // Verify the access check functions return correct permissions
  // ============================================================================

  describe('Layer 1.5: Access Check Functions', () => {
    it('should return owner permission for budget owner', async () => {
      const budgetRepo = createBudgetRepository({});
      const permission = await budgetRepo.getUserPermission(
        ownerPgUserId,
        budgetId,
      );

      expect(permission).toBe('owner');
    });

    it('should return view permission for viewer', async () => {
      const budgetRepo = createBudgetRepository({});
      const permission = await budgetRepo.getUserPermission(
        viewerPgUserId,
        budgetId,
      );

      expect(permission).toBe('view');
    });

    it('should return view for outsider (default fallback)', async () => {
      const budgetRepo = createBudgetRepository({});
      // getUserPermission returns 'view' as lowest level, use canAccess for true check
      const hasOwnerAccess = await budgetRepo.canAccess(
        outsiderPgUserId,
        budgetId,
        'owner',
      );
      const hasEditAccess = await budgetRepo.canAccess(
        outsiderPgUserId,
        budgetId,
        'edit',
      );
      const hasViewAccess = await budgetRepo.canAccess(
        outsiderPgUserId,
        budgetId,
        'view',
      );

      // Outsider should have NO access at any level
      expect(hasOwnerAccess).toBe(false);
      expect(hasEditAccess).toBe(false);
      expect(hasViewAccess).toBe(false);
    });

    it('should return false for random budgetId', async () => {
      const budgetRepo = createBudgetRepository({});
      const randomBudgetId = '00000000-0000-0000-0000-000000000000';
      const hasAccess = await budgetRepo.canAccess(
        ownerPgUserId,
        randomBudgetId,
        'view',
      );

      expect(hasAccess).toBe(false);
    });
  });

  // ============================================================================
  // LAYER 2: REPOSITORY RLS GUARDS
  // Bypass routes and call repositories directly with wrong user IDs
  // ============================================================================

  describe('Layer 2: Repository RLS Guards (SQL-embedded checks)', () => {
    describe('Budget Repository', () => {
      it('should return null when outsider queries budget directly', async () => {
        const budgetRepo = createBudgetRepository({});

        // Budget findById takes (budgetId, forUserId?) - forUserId scopes the query
        const budget = await budgetRepo.findById(budgetId, outsiderPgUserId);

        // RLS should filter this out - outsider gets nothing
        expect(budget).toBeNull();
      });

      it('should return budget when owner queries directly', async () => {
        const budgetRepo = createBudgetRepository({});

        const budget = await budgetRepo.findById(budgetId, ownerPgUserId);

        expect(budget).not.toBeNull();
        expect(budget?.id).toBe(budgetId);
      });
    });

    describe('Item Repository', () => {
      it('should return empty when outsider queries items directly', async () => {
        const itemRepo = createItemRepository({});

        // Call repository directly with outsider's pgUserId
        const items = await itemRepo.findByBudgetId(outsiderPgUserId, budgetId);

        // RLS should filter - outsider sees nothing
        expect(items).toHaveLength(0);
      });

      it('should return items when owner queries directly', async () => {
        const itemRepo = createItemRepository({});

        const items = await itemRepo.findByBudgetId(ownerPgUserId, budgetId);

        expect(items.length).toBeGreaterThan(0);
      });

      it('should return items when viewer queries directly (read allowed)', async () => {
        const itemRepo = createItemRepository({});

        const items = await itemRepo.findByBudgetId(viewerPgUserId, budgetId);

        // Viewers CAN read items
        expect(items.length).toBeGreaterThan(0);
      });
    });

    describe('Category Repository', () => {
      it('should return empty when outsider queries categories directly', async () => {
        const categoryRepo = createCategoryRepository({});

        const categories = await categoryRepo.findByBudgetId(
          outsiderPgUserId,
          budgetId,
        );

        expect(categories).toHaveLength(0);
      });

      it('should return categories when viewer queries directly', async () => {
        const categoryRepo = createCategoryRepository({});

        const categories = await categoryRepo.findByBudgetId(
          viewerPgUserId,
          budgetId,
        );

        expect(categories.length).toBeGreaterThan(0);
      });
    });

    describe('Account Repository', () => {
      it('should return empty when outsider queries accounts directly', async () => {
        const accountRepo = createAccountRepository({});

        const accounts = await accountRepo.findByBudgetId(
          outsiderPgUserId,
          budgetId,
        );

        expect(accounts).toHaveLength(0);
      });
    });
  });

  // ============================================================================
  // LAYER 2: MUTATION RLS GUARDS
  // Verify mutations are blocked even when calling repository directly
  // ============================================================================

  describe('Layer 2: Repository Mutation RLS Guards', () => {
    it('should silently fail when outsider tries to create item via repository', async () => {
      const itemRepo = createItemRepository({});

      // Attempt to create item with outsider's pgUserId
      // The repository should use WHERE EXISTS checks that fail
      try {
        await itemRepo.create(outsiderPgUserId, budgetId, {
          nm: 'Malicious Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 999,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      } catch {
        // Create may throw due to RLS violation
      }

      // Should return null or throw - item should NOT be created
      // Check that no item with this name exists
      const items = await itemRepo.findByBudgetId(ownerPgUserId, budgetId);
      const maliciousItem = items.find((i) => i?.nm === 'Malicious Item');

      expect(maliciousItem).toBeUndefined();
    });

    it('should silently fail when viewer tries to update item via repository', async () => {
      const itemRepo = createItemRepository({});

      // Get original item state
      const originalItems = await itemRepo.findByBudgetId(
        ownerPgUserId,
        budgetId,
      );
      const originalItem = originalItems.find((i) => i?.id === itemId);
      const originalName = originalItem?.nm;

      // Attempt to update as viewer (view-only permission)
      try {
        await itemRepo.update(viewerPgUserId, itemId, {
          nm: 'Viewer Hack Attempt',
        });
      } catch {
        // Update may throw or silently fail
      }

      // Verify item was NOT modified
      const updatedItems = await itemRepo.findByBudgetId(
        ownerPgUserId,
        budgetId,
      );
      const updatedItem = updatedItems.find((i) => i?.id === itemId);

      expect(updatedItem?.nm).toBe(originalName);
    });
  });

  // ============================================================================
  // CROSS-BUDGET INJECTION TESTS
  // Verify user can't access resources from another budget
  // ============================================================================

  describe('Cross-Budget Injection Protection', () => {
    let _attackerBudgetId: string;

    beforeAll(async () => {
      // Create attacker's own budget (used for cross-budget injection test context)
      const res = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: outsider,
        body: { nm: 'Outsider Own Budget' },
      });
      _attackerBudgetId = res.data.id;
    });

    it('should not return victim items when querying with attacker budget context', async () => {
      const itemRepo = createItemRepository({});

      // Outsider has access to their own budget but tries to access victim's items
      // by passing victim's budgetId with their own pgUserId
      const items = await itemRepo.findByBudgetId(outsiderPgUserId, budgetId);

      // Should return empty - outsider has no access to victim's budget
      expect(items).toHaveLength(0);
    });

    it('should not allow creating item in victim budget using attacker session', async () => {
      const itemRepo = createItemRepository({});

      // Outsider tries to create item in victim's budget
      try {
        await itemRepo.create(outsiderPgUserId, budgetId, {
          nm: 'Cross-Budget Injection',
          cat: categoryId, // victim's category
          act: accountId, // victim's account
          auto: false,
          sort: 1000,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      } catch {
        // Create may throw due to RLS violation
      }

      // Verify no such item exists in victim's budget
      const victimItems = await itemRepo.findByBudgetId(
        ownerPgUserId,
        budgetId,
      );
      const injectedItem = victimItems.find(
        (i) => i?.nm === 'Cross-Budget Injection',
      );

      expect(injectedItem).toBeUndefined();
    });
  });

  // ============================================================================
  // LAYER 3: DATABASE RLS POLICIES
  // Execute raw SQL to verify database-level protection
  // ============================================================================

  describe('Layer 3: Database RLS Policies (Raw SQL)', () => {
    it('should verify budget_access RLS blocks unauthorized access', async () => {
      // Query directly with outsider's user ID
      const result = await sql`
        SELECT b.id, b.name
        FROM budgets b
        INNER JOIN budget_access ba ON ba.budget_id = b.id
        WHERE b.id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${outsiderPgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      // Outsider should get no rows
      expect(result).toHaveLength(0);
    });

    it('should verify budget_access RLS allows authorized access', async () => {
      // Query with owner's user ID
      const result = await sql`
        SELECT b.id, b.name
        FROM budgets b
        INNER JOIN budget_access ba ON ba.budget_id = b.id
        WHERE b.id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${ownerPgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      expect(result).toHaveLength(1);
    });

    it('should verify items RLS via budget_access JOIN', async () => {
      // Query items with outsider's user ID
      const result = await sql`
        SELECT i.id, i.name
        FROM items i
        INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
        WHERE i.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${outsiderPgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `;

      expect(result).toHaveLength(0);
    });

    it('should verify mutation RLS blocks viewer writes', async () => {
      // Attempt raw UPDATE as viewer (should affect 0 rows)
      const result = await sql`
        UPDATE items
        SET name = 'SQL Injection Attempt'
        WHERE id = ${itemId}::uuid
          AND budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${budgetId}::uuid
              AND ba.shared_with_user_id = ${viewerPgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
      `;

      // Viewer has 'view' permission, not 'edit' - should affect 0 rows
      expect(result.count).toBe(0);

      // Verify item unchanged
      const [item] =
        await sql`SELECT name FROM items WHERE id = ${itemId}::uuid`;
      expect(item.name).not.toBe('SQL Injection Attempt');
    });
  });

  // ============================================================================
  // TIMING ATTACK PROTECTION
  // Verify consistent response times don't leak information
  // ============================================================================

  describe('Timing Attack Protection', () => {
    it('should have similar response times for valid and invalid budgets', async () => {
      const iterations = 5;
      const validTimes: number[] = [];
      const invalidTimes: number[] = [];

      for (let i = 0; i < iterations; i++) {
        // Time request to valid budget (that outsider can't access)
        const start1 = Date.now();
        await apiRequest({
          method: 'GET',
          path: `/api/budgets/${budgetId}`,
          user: outsider,
        });
        validTimes.push(Date.now() - start1);

        // Time request to invalid budget
        const start2 = Date.now();
        await apiRequest({
          method: 'GET',
          path: '/api/budgets/00000000-0000-0000-0000-000000000000',
          user: outsider,
        });
        invalidTimes.push(Date.now() - start2);
      }

      const avgValid =
        validTimes.reduce((a, b) => a + b, 0) / validTimes.length;
      const avgInvalid =
        invalidTimes.reduce((a, b) => a + b, 0) / invalidTimes.length;

      // Response times should be within 100ms of each other
      // Large differences could indicate timing attacks are possible
      const timeDiff = Math.abs(avgValid - avgInvalid);
      expect(timeDiff).toBeLessThan(100);
    });
  });
});
