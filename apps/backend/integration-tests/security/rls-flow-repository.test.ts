/**
 * Item Repository RLS Tests
 *
 * Test IDs: ITM-R01 to ITM-W09
 *
 * Tests all item repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (findById, findByBudgetId, findByAccountId, findByCategoryId): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (create, update, delete, reorder, bulk ops): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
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
import { FlowRepository } from '../../src/repositories/flow.repository';
import { CategoryRepository } from '../../src/repositories/category.repository';
import {
  CategoryReplacementRequiredError,
  InvalidReplacementCategoryError,
} from '../../src/errors/category.errors';
import { InvalidReplacementAccountError } from '../../src/errors/account.errors';
import { randomUUID } from 'crypto';

describe('Item Repository RLS (ITM-R01 to ITM-W09)', () => {
  let fixture: RLSTestFixture;
  let flowRepo: FlowRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('ItemRLS');
    flowRepo = new FlowRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // ITM-R01: findById
  // ==========================================================================

  describe('ITM-R01: findById', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find item by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const item = await flowRepo.findById(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );

          expect(item).not.toBeNull();
          expect(item?.id).toBe(fixture.items[0].id);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find item by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const item = await flowRepo.findById(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );

          expect(item).toBeNull();
        },
      );
    });
  });

  // ==========================================================================
  // ITM-R02: findByBudgetId
  // ==========================================================================

  describe('ITM-R02: findByBudgetId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find all items in budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(items.length).toBeGreaterThan(0);
          expect(items.length).toBe(fixture.items.length);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find items in budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-R03: findByAccountId
  // ==========================================================================

  describe('ITM-R03: findByAccountId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find items by account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByAccountId(
            user.pgUserId,
            fixture.budget.id,
            fixture.accounts[0].id,
          );

          // Should return items associated with this account (may be empty if no items)
          expect(Array.isArray(items)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find items by account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByAccountId(
            user.pgUserId,
            fixture.budget.id,
            fixture.accounts[0].id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-R04: findByCategoryId
  // ==========================================================================

  describe('ITM-R04: findByCategoryId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find items by category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByCategoryId(
            user.pgUserId,
            fixture.budget.id,
            fixture.categories[0].id,
          );

          // Should return items associated with this category (may be empty if no items)
          expect(Array.isArray(items)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find items by category',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = await flowRepo.findByCategoryId(
            user.pgUserId,
            fixture.budget.id,
            fixture.categories[0].id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-R05: findByIdsWithFullDetailsRaw
  // ==========================================================================

  describe('ITM-R05: findByIdsWithFullDetailsRaw', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find items by IDs (raw)',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const itemIds = fixture.items.map((i) => i.id);
          const items = await flowRepo.findByIdsWithFullDetailsRaw(
            user.pgUserId,
            itemIds,
            fixture.budget.id,
          );

          expect(items.length).toBeGreaterThan(0);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find items by IDs (raw)',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const itemIds = fixture.items.map((i) => i.id);
          const items = await flowRepo.findByIdsWithFullDetailsRaw(
            user.pgUserId,
            itemIds,
            fixture.budget.id,
          );

          expect(items).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-R06: findScheduleAmountsByFlowIds
  // ==========================================================================

  describe('ITM-R06: findScheduleAmountsByFlowIds', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find schedule amounts by item IDs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const itemIds = fixture.items.map((i) => i.id);
          const amounts = await flowRepo.findScheduleAmountsByFlowIds(
            user.pgUserId,
            itemIds,
          );

          // Returns a Map, may have entries if items have schedules
          expect(amounts instanceof Map).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find schedule amounts by item IDs',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const itemIds = fixture.items.map((i) => i.id);
          const amounts = await flowRepo.findScheduleAmountsByFlowIds(
            user.pgUserId,
            itemIds,
          );

          // Should return empty map
          expect(amounts.size).toBe(0);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W01: create
  // ==========================================================================

  describe('ITM-W01: create', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can create item',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          // Create item with firebaseUid for SSE (required)
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const item = await repoWithUid.create(
            user.pgUserId,
            fixture.budget.id,
            {
              nm: `Test Item by ${role}`,
              act: fixture.accounts[0].id,
              cat: fixture.categories[0].id,
              sort: 100,
              sch: [
                {
                  amt: 100,
                  rep: false,
                  on: new Date(),
                },
              ],
              upd: new Date().toISOString(),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          );

          expect(item).not.toBeNull();
          expect(item?.nm).toBe(`Test Item by ${role}`);

          const afterCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount + 1);

          // Cleanup
          await repoWithUid.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            item!.id,
          );
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot create item',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          try {
            await repoWithUid.create(user.pgUserId, fixture.budget.id, {
              nm: `Unauthorized Item by ${role}`,
              act: fixture.accounts[0].id,
              cat: fixture.categories[0].id,
              sort: 999,
              sch: [
                {
                  amt: 9999,
                  rep: false,
                  on: new Date(),
                },
              ],
              upd: new Date().toISOString(),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any);
          } catch {
            // Expected to throw
          }

          const afterCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W02: update
  // ==========================================================================

  describe('ITM-W02: update', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can update item',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetItem = fixture.items[0];
          const originalItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            targetItem.id,
            fixture.budget.id,
          );
          const originalName = originalItem?.nm;

          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const newName = `Updated by ${role} ${Date.now()}`;
          await repoWithUid.update(user.pgUserId, targetItem.id, {
            nm: newName,
          });

          const updatedItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            targetItem.id,
            fixture.budget.id,
          );
          expect(updatedItem?.nm).toBe(newName);

          // Restore original name
          await repoWithUid.update(fixture.owner.pgUserId, targetItem.id, {
            nm: originalName,
          });
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update item',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const targetItem = fixture.items[0];
          const originalItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            targetItem.id,
            fixture.budget.id,
          );
          const originalName = originalItem?.nm;

          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          try {
            await repoWithUid.update(user.pgUserId, targetItem.id, {
              nm: `Hack by ${role}`,
            });
          } catch {
            // Expected
          }

          const item = await flowRepo.findById(
            fixture.owner.pgUserId,
            targetItem.id,
            fixture.budget.id,
          );
          expect(item?.nm).toBe(originalName);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W03: delete
  // ==========================================================================

  describe('ITM-W03: delete', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can delete item',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create item to delete
          const repoWithUid = new FlowRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const tempItem = await repoWithUid.create(
            fixture.owner.pgUserId,
            fixture.budget.id,
            {
              nm: `Temp Item to Delete by ${role}`,
              act: fixture.accounts[0].id,
              cat: fixture.categories[0].id,
              sort: 999,
              sch: [{ amt: 50, rep: false, on: new Date() }],
              upd: new Date().toISOString(),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          );

          const beforeCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          // Delete as the role being tested
          const userRepo = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });
          await userRepo.delete(user.pgUserId, fixture.budget.id, tempItem!.id);

          const afterCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount - 1);
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot delete item',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create item to try to delete
          const repoWithUid = new FlowRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const tempItem = await repoWithUid.create(
            fixture.owner.pgUserId,
            fixture.budget.id,
            {
              nm: `Target for ${role} delete`,
              act: fixture.accounts[0].id,
              cat: fixture.categories[0].id,
              sort: 998,
              sch: [{ amt: 75, rep: false, on: new Date() }],
              upd: new Date().toISOString(),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          );

          const beforeCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const userRepo = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          try {
            await userRepo.delete(
              user.pgUserId,
              fixture.budget.id,
              tempItem!.id,
            );
          } catch {
            // Expected
          }

          const afterCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);

          // Cleanup
          await repoWithUid.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            tempItem!.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W04: reorderFlows
  // ==========================================================================

  describe('ITM-W04: reorderFlows', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can reorder items',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = fixture.items;

          // Get original sort orders
          const originalItems = await flowRepo.findByBudgetId(
            fixture.owner.pgUserId,
            fixture.budget.id,
          );
          const originalOrders = originalItems
            .filter((i) => i !== null)
            .map((i) => ({ id: i!.id, sort: i!.sort }));

          // Reorder
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const newOrders = items.map((item, index) => ({
            id: item.id,
            sort: (items.length - index) * 10, // Reverse order
          }));

          const updated = await repoWithUid.reorderFlows(
            user.pgUserId,
            fixture.budget.id,
            newOrders,
          );
          expect(updated).toBe(items.length);

          // Restore original orders
          await repoWithUid.reorderFlows(
            fixture.owner.pgUserId,
            fixture.budget.id,
            originalOrders,
          );
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot reorder items',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const items = fixture.items;

          // Get original sort orders
          const originalItems = await flowRepo.findByBudgetId(
            fixture.owner.pgUserId,
            fixture.budget.id,
          );
          const originalSorts = new Map(
            originalItems
              .filter((i) => i !== null)
              .map((i) => [i!.id, i!.sort]),
          );

          // Attempt to reorder
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const newOrders = items.map((item, index) => ({
            id: item.id,
            sort: (items.length - index) * 100,
          }));

          const updated = await repoWithUid.reorderFlows(
            user.pgUserId,
            fixture.budget.id,
            newOrders,
          );
          expect(updated).toBe(0); // Should update 0 items

          // Verify order unchanged
          const afterItems = await flowRepo.findByBudgetId(
            fixture.owner.pgUserId,
            fixture.budget.id,
          );
          for (const item of afterItems) {
            if (item) {
              expect(item.sort).toBe(originalSorts.get(item.id) ?? item.sort);
            }
          }
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W05: updateAccountReferences
  // ==========================================================================

  describe('ITM-W05: updateAccountReferences', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can update account references',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create an item with account0, then update to account1
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const tempItem = await repoWithUid.create(
            user.pgUserId,
            fixture.budget.id,
            {
              nm: `Ref Update Item by ${role}`,
              act: fixture.accounts[0].id,
              cat: fixture.categories[0].id,
              sort: 100,
              sch: [{ amt: 100, rep: false, on: new Date() }],
              upd: new Date().toISOString(),
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } as any,
          );

          // Update references
          await repoWithUid.updateAccountReferences(
            user.pgUserId,
            fixture.budget.id,
            fixture.accounts[0].id,
            fixture.accounts[1].id,
          );

          // Verify update
          const updatedItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            tempItem!.id,
            fixture.budget.id,
          );
          expect(updatedItem?.act).toBe(fixture.accounts[1].id);

          // Cleanup
          await repoWithUid.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            tempItem!.id,
          );
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update account references, and cannot tell a real destination from a missing one',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Get original account for first item
          const originalItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          const originalAccountId = originalItem?.act;

          // Attempt to update references
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          // The destination check carries the caller's edit access, so a
          // real account and a random id are refused identically: the
          // answer never says whether the id exists in a budget the caller
          // cannot edit.
          for (const destination of [fixture.accounts[1].id, randomUUID()]) {
            await expect(
              repoWithUid.updateAccountReferences(
                user.pgUserId,
                fixture.budget.id,
                fixture.accounts[0].id,
                destination,
              ),
            ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
          }

          // Verify unchanged
          const afterItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          expect(afterItem?.act).toBe(originalAccountId);
        },
      );
    });
  });

  describe('ITM-W05: updateAccountReferences destination checks (D-128)', () => {
    it("an owner cannot move flows onto the same account, another budget's account, or a missing one", async () => {
      const repoWithUid = new FlowRepository({
        firebaseUid: fixture.owner.firebaseUid,
      });
      const before = await flowRepo.findById(
        fixture.owner.pgUserId,
        fixture.items[0].id,
        fixture.budget.id,
      );
      const from = before!.act;

      // Refused, not silently empty: the caller can tell a bad destination
      // from "no flow used the old account".
      for (const destination of [
        from,
        fixture.publicAccounts[0].id,
        randomUUID(),
      ]) {
        await expect(
          repoWithUid.updateAccountReferences(
            fixture.owner.pgUserId,
            fixture.budget.id,
            from,
            destination,
          ),
        ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
      }

      const after = await flowRepo.findById(
        fixture.owner.pgUserId,
        fixture.items[0].id,
        fixture.budget.id,
      );
      expect(after?.act).toBe(from);
    });

    it('a valid destination with nothing to move returns 0', async () => {
      const repoWithUid = new FlowRepository({
        firebaseUid: fixture.owner.firebaseUid,
      });
      const updated = await repoWithUid.updateAccountReferences(
        fixture.owner.pgUserId,
        fixture.budget.id,
        randomUUID(),
        fixture.accounts[1].id,
      );
      expect(updated).toBe(0);
    });
  });

  // ==========================================================================
  // ITM-W06: updateCategoryReferences
  // ==========================================================================

  describe('ITM-W06: updateCategoryReferences', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update category references, and cannot tell a real destination from a missing one',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Get original category for first item
          const originalItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          const originalCategoryId = originalItem?.cat;

          // Attempt to update references
          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          // The destination check carries the caller's edit access, so a
          // real category and a random id are refused identically.
          for (const destination of [fixture.categories[1].id, randomUUID()]) {
            await expect(
              repoWithUid.updateCategoryReferences(
                user.pgUserId,
                fixture.budget.id,
                fixture.categories[0].id,
                destination,
              ),
            ).rejects.toBeInstanceOf(InvalidReplacementCategoryError);
          }

          // Verify unchanged
          const afterItem = await flowRepo.findById(
            fixture.owner.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          expect(afterItem?.cat).toBe(originalCategoryId);
        },
      );
    });
  });

  describe('ITM-W06: updateCategoryReferences destination checks (R013)', () => {
    it('an owner cannot move flows to a category of another type or another budget', async () => {
      const categoryRepo = new CategoryRepository({
        firebaseUid: fixture.owner.firebaseUid,
      });
      const income = await categoryRepo.create(fixture.owner.pgUserId, {
        bgt: fixture.budget.id,
        nm: `W06 Income ${Date.now()}`,
        typ: 'I',
        sort: 990,
      });
      const repoWithUid = new FlowRepository({
        firebaseUid: fixture.owner.firebaseUid,
      });
      try {
        // Refused, not silently empty: the caller can tell a bad destination
        // from "no flow used the old category".
        await expect(
          repoWithUid.updateCategoryReferences(
            fixture.owner.pgUserId,
            fixture.budget.id,
            fixture.categories[0].id,
            income.id,
          ),
        ).rejects.toBeInstanceOf(InvalidReplacementCategoryError);

        await expect(
          repoWithUid.updateCategoryReferences(
            fixture.owner.pgUserId,
            fixture.budget.id,
            fixture.categories[0].id,
            fixture.publicCategories[0].id,
          ),
        ).rejects.toBeInstanceOf(InvalidReplacementCategoryError);

        const afterItem = await flowRepo.findById(
          fixture.owner.pgUserId,
          fixture.items[0].id,
          fixture.budget.id,
        );
        expect(afterItem?.cat).toBe(fixture.categories[0].id);
      } finally {
        await categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          income.id,
        );
      }
    });
  });

  // ==========================================================================
  // ITM-W07: bulkDeleteByAccountId
  // ==========================================================================

  describe('ITM-W07: bulkDeleteByAccountId', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk delete items by account',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const beforeCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const repoWithUid = new FlowRepository({
            firebaseUid: user.firebaseUid,
          });

          const deleted = await repoWithUid.bulkDeleteByAccountId(
            user.pgUserId,
            fixture.budget.id,
            fixture.accounts[0].id,
          );

          expect(deleted).toBe(0);

          const afterCount = (
            await flowRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // ITM-W08: category delete never bulk-deletes flows (R013)
  // bulkDeleteByCategoryId was removed: a category with flows can only be
  // deleted by moving them to a replacement, whoever asks.
  // ==========================================================================

  describe('ITM-W08: category delete never bulk-deletes flows', () => {
    it('an owner deleting an in-use category without a replacement is refused and keeps every flow', async () => {
      const categoryRepo = new CategoryRepository({
        firebaseUid: fixture.owner.firebaseUid,
      });
      const beforeCount = (
        await flowRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      await expect(
        categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          fixture.categories[0].id,
        ),
      ).rejects.toBeInstanceOf(CategoryReplacementRequiredError);

      const afterCount = (
        await flowRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;
      expect(afterCount).toBe(beforeCount);
    });
  });

  // ==========================================================================
  // ITM-W09: Schedule position methods (markScheduleResolved, markScheduleDeleted)
  // These write to schedule_resolved_positions / schedule_deleted_positions and
  // MUST enforce RLS via schedule -> item -> budget_access in the statement
  // itself, not rely on the caller having obtained the scheduleId through item
  // access. A read-only collaborator can legitimately see schedule IDs, so the
  // write must independently re-check edit/owner permission. See
  // docs/code-reviews/2026-06-09-main-branch-security-review.md
  // ==========================================================================

  describe('ITM-W09: Schedule position operations', () => {
    // Global unique position per test so persisted rows never collide across cases
    let nextPosition = 6000;

    // Read back the owner's view of a schedule's resolved/deleted positions
    const readPositions = async (scheduleId: string) => {
      const item = await flowRepo.findById(
        fixture.owner.pgUserId,
        fixture.items[0].id,
        fixture.budget.id,
      );
      const schedule = item?.sch?.find((s) => s.id === scheduleId);
      return { res: schedule?.res ?? [], del: schedule?.del ?? [] };
    };

    describe('markScheduleResolved', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can mark a schedule position resolved',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const scheduleId = fixture.items[0].scheduleId;
          expect(scheduleId).toBeDefined();
          const position = nextPosition++;

          await flowRepo.markScheduleResolved(
            user.pgUserId,
            fixture.budget.id,
            scheduleId!,
            position,
          );

          const { res } = await readPositions(scheduleId!);
          expect(res).toContain(position);
        },
      );

      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot mark a schedule position resolved (no RLS bypass via known scheduleId)',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // Attacker supplies the owner's real scheduleId, which a read-only
          // collaborator can legitimately observe. The embedded budget_access
          // check must make this a silent no-op for non-edit users.
          const scheduleId = fixture.items[0].scheduleId;
          expect(scheduleId).toBeDefined();
          const position = nextPosition++;

          await flowRepo.markScheduleResolved(
            user.pgUserId,
            fixture.budget.id,
            scheduleId!,
            position,
          );

          const { res } = await readPositions(scheduleId!);
          expect(res).not.toContain(position);
        },
      );
    });

    describe('markScheduleDeleted', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can mark a schedule position deleted',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const scheduleId = fixture.items[0].scheduleId;
          expect(scheduleId).toBeDefined();
          const position = nextPosition++;

          await flowRepo.markScheduleDeleted(
            user.pgUserId,
            fixture.budget.id,
            scheduleId!,
            position,
          );

          const { del } = await readPositions(scheduleId!);
          expect(del).toContain(position);
        },
      );

      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot mark a schedule position deleted (no RLS bypass via known scheduleId)',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const scheduleId = fixture.items[0].scheduleId;
          expect(scheduleId).toBeDefined();
          const position = nextPosition++;

          await flowRepo.markScheduleDeleted(
            user.pgUserId,
            fixture.budget.id,
            scheduleId!,
            position,
          );

          const { del } = await readPositions(scheduleId!);
          expect(del).not.toContain(position);
        },
      );
    });
  });
});
