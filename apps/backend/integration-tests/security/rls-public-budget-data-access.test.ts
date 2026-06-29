/**
 * Public Budget Data Access RLS Tests
 *
 * Test IDs: PBD-R01 to PBD-R09
 *
 * These tests verify that users who subscribe to PUBLIC budgets (via public_budget_users)
 * can read budget data using the dedicated findByPublicBudget repository methods.
 *
 * CRITICAL: Public budgets use a DIFFERENT access path than shared budgets:
 * - Shared budgets: access via budget_access table
 * - Public budgets: access via public_budget_users table
 *
 * This was a coverage gap discovered when security-in-depth changes broke public budget
 * viewing because repository queries only checked budget_access.
 *
 * Permission Matrix for Public Budgets:
 * - owner: Full access (via budget_access as owner)
 * - publicViewer: Read-only access (via public_budget_users subscription)
 * - outsider: No access (not subscribed to public budget)
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  PERMISSION_MATRIX,
  type RLSTestFixture,
  type PermissionLevel,
} from '../utils/rls-test-fixture';
import { closeTestDatabaseConnection } from '../utils/rls-test-helpers';
import { AccountRepository } from '../../src/repositories/account.repository';
import { CategoryRepository } from '../../src/repositories/category.repository';
import { ItemRepository } from '../../src/repositories/item.repository';
import { ItemEventChangeRepository } from '../../src/repositories/item-event-change.repository';
import { apiRequest } from '../utils/test-helpers';

describe('Public Budget Data Access RLS (PBD-R01 to PBD-R09)', () => {
  let fixture: RLSTestFixture;
  let accountRepo: AccountRepository;
  let categoryRepo: CategoryRepository;
  let itemRepo: ItemRepository;
  let changeRepo: ItemEventChangeRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('PublicBudgetDataRLS');
    accountRepo = new AccountRepository({});
    categoryRepo = new CategoryRepository({});
    itemRepo = new ItemRepository({});
    changeRepo = new ItemEventChangeRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // ACCOUNT REPOSITORY - PUBLIC BUDGET ACCESS
  // ==========================================================================

  describe('PBD-R01: AccountRepository.findByPublicBudget', () => {
    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget accounts via findByPublicBudget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const accounts = await accountRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(accounts.length).toBeGreaterThan(0);
          expect(accounts.length).toBe(fixture.publicAccounts.length);
        },
      );
    });

    describe('Denied: outsider (not subscribed)', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget accounts',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const accounts = await accountRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(accounts).toHaveLength(0);
        },
      );
    });
  });

  describe('PBD-R02: publicViewer cannot access SHARED budget via findByBudgetId', () => {
    it('publicViewer gets empty array for shared budget (no budget_access entry)', async () => {
      const accounts = await accountRepo.findByBudgetId(
        fixture.publicViewer.pgUserId,
        fixture.budget.id, // Shared budget, not public
      );

      // publicViewer has no entry in budget_access for the shared budget
      expect(accounts).toHaveLength(0);
    });
  });

  // ==========================================================================
  // CATEGORY REPOSITORY - PUBLIC BUDGET ACCESS
  // ==========================================================================

  describe('PBD-R03: CategoryRepository.findByPublicBudget', () => {
    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget categories via findByPublicBudget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const categories = await categoryRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(categories.length).toBeGreaterThan(0);
          expect(categories.length).toBe(fixture.publicCategories.length);
        },
      );
    });

    describe('Denied: outsider (not subscribed)', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget categories',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const categories = await categoryRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(categories).toHaveLength(0);
        },
      );
    });
  });

  describe('PBD-R04: publicViewer cannot access SHARED budget categories via findByBudgetId', () => {
    it('publicViewer gets empty array for shared budget categories', async () => {
      const categories = await categoryRepo.findByBudgetId(
        fixture.publicViewer.pgUserId,
        fixture.budget.id,
      );

      expect(categories).toHaveLength(0);
    });
  });

  // ==========================================================================
  // ITEM REPOSITORY - PUBLIC BUDGET ACCESS
  // ==========================================================================

  describe('PBD-R05: ItemRepository.findByPublicBudget', () => {
    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget items via findByPublicBudget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await itemRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(items.length).toBeGreaterThan(0);
          expect(items.length).toBe(fixture.publicItems.length);
        },
      );
    });

    describe('Denied: outsider (not subscribed)', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget items',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await itemRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  describe('PBD-R06: publicViewer cannot access SHARED budget items via findByBudgetId', () => {
    it('publicViewer gets empty array for shared budget items', async () => {
      const items = await itemRepo.findByBudgetId(
        fixture.publicViewer.pgUserId,
        fixture.budget.id,
      );

      expect(items).toHaveLength(0);
    });
  });

  // ==========================================================================
  // ITEM REPOSITORY - PUBLIC BUDGET FILTERED QUERIES
  // ==========================================================================

  describe('PBD-R07: ItemRepository.findByPublicBudgetAccountId', () => {
    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget items by account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const accountId = fixture.publicAccounts[0].id;

          const items = await itemRepo.findByPublicBudgetAccountId(
            user.pgUserId,
            fixture.publicBudget.id,
            accountId,
          );

          // Should return items for this account (at least 1)
          expect(items.length).toBeGreaterThanOrEqual(1);
          // All returned items should reference the queried account
          for (const item of items) {
            expect(item!.act).toBe(accountId);
          }
        },
      );
    });

    describe('Denied: outsider', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget items by account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await itemRepo.findByPublicBudgetAccountId(
            user.pgUserId,
            fixture.publicBudget.id,
            fixture.publicAccounts[0].id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  describe('PBD-R08: ItemRepository.findByPublicBudgetCategoryId', () => {
    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget items by category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const categoryId = fixture.publicCategories[0].id;

          const items = await itemRepo.findByPublicBudgetCategoryId(
            user.pgUserId,
            fixture.publicBudget.id,
            categoryId,
          );

          // Should return items for this category (at least 1)
          expect(items.length).toBeGreaterThanOrEqual(1);
          // All returned items should reference the queried category
          for (const item of items) {
            expect(item!.cat).toBe(categoryId);
          }
        },
      );
    });

    describe('Denied: outsider', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget items by category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await itemRepo.findByPublicBudgetCategoryId(
            user.pgUserId,
            fixture.publicBudget.id,
            fixture.publicCategories[0].id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITEM EVENT CHANGE REPOSITORY - PUBLIC BUDGET ACCESS
  // ==========================================================================

  describe('PBD-R10: ItemEventChangeRepository.findByPublicBudget', () => {
    // The shared fixture creates items without schedules and never seeds change
    // records. Seed a tracked item + a change here so R10 has something to read
    // without affecting prior describe blocks.
    let trackedItemId: string;
    let trackedScheduleId: string;
    let trackedChangeId: string;

    beforeAll(async () => {
      const itemRes = await apiRequest<{
        id: string;
        sch: Array<{ id: string }>;
      }>({
        method: 'POST',
        path: `/api/budgets/${fixture.publicBudget.id}/items`,
        user: fixture.owner,
        body: {
          nm: 'PBD-R10 Tracked Item',
          cat: fixture.publicCategories[0].id,
          act: fixture.publicAccounts[0].id,
          auto: false,
          sort: 99,
          sch: [
            {
              amt: 1234,
              rep: true,
              weekly: false,
              evy: 1,
              dts: [1, 15],
            },
          ],
        },
      });
      trackedItemId = itemRes.data.id;
      trackedScheduleId = itemRes.data.sch[0].id;

      const changeRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${fixture.publicBudget.id}/changes`,
        user: fixture.owner,
        body: {
          itemId: trackedItemId,
          schId: trackedScheduleId,
          pos: 20260101,
          sort: 7.5,
        },
      });
      trackedChangeId = changeRes.data.id;
    });

    describe('Allowed: owner, publicViewer', () => {
      it.each(PERMISSION_MATRIX.publicReadAllowed)(
        '%s can read public budget changes via findByPublicBudget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );
          expect(changes.length).toBeGreaterThan(0);
          expect(changes.some((c) => c.id === trackedChangeId)).toBe(true);
        },
      );
    });

    describe('Denied: outsider (not subscribed)', () => {
      it.each(PERMISSION_MATRIX.publicReadDenied)(
        '%s cannot read public budget changes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByPublicBudget(
            user.pgUserId,
            fixture.publicBudget.id,
          );
          expect(changes).toHaveLength(0);
        },
      );
    });

    it('publicViewer reading a SHARED budget via findByPublicBudget gets empty array', async () => {
      // Symmetric guarantee with PBD-R02/R04/R06: the public-path query rejects
      // non-public budgets even if the user happened to be subscribed.
      const changes = await changeRepo.findByPublicBudget(
        fixture.publicViewer.pgUserId,
        fixture.budget.id,
      );
      expect(changes).toHaveLength(0);
    });
  });

  // ==========================================================================
  // PUBLIC BUDGET WRITE OPERATIONS (SHOULD ALL FAIL FOR NON-OWNERS)
  // ==========================================================================

  describe('PBD-R09: Public budgets are read-only for non-owners', () => {
    it('publicViewer cannot create account in public budget', async () => {
      const beforeCount = (
        await accountRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;

      try {
        await accountRepo.create(fixture.publicViewer.pgUserId, {
          bgt: fixture.publicBudget.id,
          nm: 'Unauthorized Account',
          bal: 9999,
          sort: 999,
          typ: 'checking',
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any);
      } catch {
        // Expected to throw or silently fail
      }

      const afterCount = (
        await accountRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;
      expect(afterCount).toBe(beforeCount);
    });

    it('publicViewer cannot create category in public budget', async () => {
      const beforeCount = (
        await categoryRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;

      try {
        await categoryRepo.create(fixture.publicViewer.pgUserId, {
          bgt: fixture.publicBudget.id,
          nm: 'Unauthorized Category',
          typ: 'E',
          sort: 999,
        });
      } catch {
        // Expected
      }

      const afterCount = (
        await categoryRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;
      expect(afterCount).toBe(beforeCount);
    });

    it('publicViewer cannot create item in public budget', async () => {
      const beforeCount = (
        await itemRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;

      try {
        await itemRepo.create(
          fixture.publicViewer.pgUserId,
          fixture.publicBudget.id,
          {
            nm: 'Unauthorized Item',
            cat: fixture.publicCategories[0].id,
            act: fixture.publicAccounts[0].id,
            auto: false,
            sort: 999,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        );
      } catch {
        // Expected
      }

      const afterCount = (
        await itemRepo.findByPublicBudget(
          fixture.owner.pgUserId,
          fixture.publicBudget.id,
        )
      ).length;
      expect(afterCount).toBe(beforeCount);
    });
  });
});
