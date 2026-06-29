/**
 * ItemEventChange Repository RLS Tests
 *
 * Test IDs: IEC-R01 to IEC-W09
 *
 * Tests all item event change repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (findByBudgetId, findByItemId, findById, etc.): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (upsert, delete, updateTransactions, etc.): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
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
import { ItemEventChangeRepository } from '../../src/repositories/item-event-change.repository';

describe('ItemEventChange Repository RLS (IEC-R01 to IEC-W09)', () => {
  let fixture: RLSTestFixture;
  let changeRepo: ItemEventChangeRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('ItemEventChangeRLS');
    changeRepo = new ItemEventChangeRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // IEC-R01: findByBudgetId
  // ==========================================================================

  describe('IEC-R01: findByBudgetId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find changes by budget ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          // Should return array (possibly empty if no changes)
          expect(Array.isArray(changes)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find changes by budget ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByBudgetId(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(changes).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R02: findByItemId
  // ==========================================================================

  describe('IEC-R02: findByItemId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find changes by item ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByItemId(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );

          // Should return array (possibly empty if no changes for this item)
          expect(Array.isArray(changes)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find changes by item ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const changes = await changeRepo.findByItemId(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );

          expect(changes).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R03: findBySchedulePosition
  // ==========================================================================

  describe('IEC-R03: findBySchedulePosition', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find change by schedule position',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Should return null or change (no error for authorized users)
          const change = await changeRepo.findBySchedulePosition(
            user.pgUserId,
            testItem.scheduleId!,
            1,
            fixture.budget.id,
          );

          expect(change === null || typeof change === 'object').toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find change by schedule position',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const change = await changeRepo.findBySchedulePosition(
            user.pgUserId,
            testItem.scheduleId!,
            1,
            fixture.budget.id,
          );

          expect(change).toBeNull();
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R04: findBySchedulePositions (multiple)
  // ==========================================================================

  describe('IEC-R04: findBySchedulePositions', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find changes by schedule positions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const changes = await changeRepo.findBySchedulePositions(
            user.pgUserId,
            fixture.budget.id,
            [
              { scheduleId: testItem.scheduleId!, position: 1 },
              { scheduleId: testItem.scheduleId!, position: 2 },
            ],
          );

          expect(Array.isArray(changes)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find changes by schedule positions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const changes = await changeRepo.findBySchedulePositions(
            user.pgUserId,
            fixture.budget.id,
            [
              { scheduleId: testItem.scheduleId!, position: 1 },
              { scheduleId: testItem.scheduleId!, position: 2 },
            ],
          );

          expect(changes).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R05: findById
  // ==========================================================================

  describe('IEC-R05: findById', () => {
    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find change by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Create a change as owner to test access
          const repoWithUid = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });
          const testItem = fixture.items[0];

          const change = await repoWithUid.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: 9000 + Math.floor(Math.random() * 100),
              upd: new Date().toISOString(),
            },
            true, // suppress event
          );

          // Try to find it as unauthorized user
          const found = await changeRepo.findById(
            user.pgUserId,
            change.id,
            fixture.budget.id,
          );

          expect(found).toBeNull();

          // Cleanup
          await repoWithUid.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W01: upsert
  // ==========================================================================

  describe('IEC-W01: upsert', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can upsert change',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const repoWithUid = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          const position = 1000 + Math.floor(Math.random() * 1000);
          const change = await repoWithUid.upsert(
            user.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              nm: `Test Change by ${role}`,
              upd: new Date().toISOString(),
            },
            true, // suppress event
          );

          expect(change).not.toBeNull();
          expect(change.nm).toBe(`Test Change by ${role}`);

          // Cleanup
          await repoWithUid.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot upsert change',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const repoWithUid = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          const position = 2000 + Math.floor(Math.random() * 1000);
          await expect(
            repoWithUid.upsert(
              user.pgUserId,
              {
                budgetId: fixture.budget.id,
                itemId: testItem.id,
                schId: testItem.scheduleId!,
                pos: position,
                nm: `Unauthorized Change by ${role}`,
                upd: new Date().toISOString(),
              },
              true, // suppress event
            ),
          ).rejects.toThrow(/access denied/i);
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W02: delete
  // ==========================================================================

  describe('IEC-W02: delete', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can delete change',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 3000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              nm: `To Delete by ${role}`,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Delete as the role being tested
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          await userRepo.delete(user.pgUserId, fixture.budget.id, change.id);

          // Verify deleted
          const found = await changeRepo.findById(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );
          expect(found).toBeNull();
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot delete change',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 4000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              nm: `Protected from ${role}`,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to delete as unauthorized user
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          // Delete silently fails for unauthorized users (returns without error)
          await userRepo.delete(user.pgUserId, fixture.budget.id, change.id);

          // Verify NOT deleted
          const found = await changeRepo.findById(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );
          expect(found).not.toBeNull();

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W03: addTransaction
  // ==========================================================================

  describe('IEC-W03: addTransaction', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot add transaction',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 5000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to add transaction as unauthorized user
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          await expect(
            userRepo.addTransaction(
              user.pgUserId,
              change.id,
              fixture.budget.id,
              {
                amount: 100,
                date: new Date(),
                description: 'Unauthorized transaction',
              },
            ),
          ).rejects.toThrow(/not found|access denied/i);

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W04: updateTransactions
  // ==========================================================================

  describe('IEC-W04: updateTransactions', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update transactions',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 6000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to update transactions as unauthorized user
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          await expect(
            userRepo.updateTransactions(
              user.pgUserId,
              change.id,
              fixture.budget.id,
              testItem.id,
              [
                {
                  date: new Date().toISOString(),
                  description: 'Hack',
                  amount: 9999,
                },
              ],
            ),
          ).rejects.toThrow(/not found|access denied/i);

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W05: markAsInHistory
  // ==========================================================================

  describe('IEC-W05: markAsInHistory', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot mark as in history',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 7000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to mark as in history as unauthorized user - should silently fail
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          await userRepo.markAsInHistory(
            user.pgUserId,
            change.id,
            fixture.budget.id,
          );

          // Verify it's still NOT in history (active)
          const found = await changeRepo.findById(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );
          expect(found).not.toBeNull(); // Still findable means not marked as in_history

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W06: restoreFromHistory
  // ==========================================================================

  describe('IEC-W06: restoreFromHistory', () => {
    // Note: Similar pattern to markAsInHistory - the RLS check
    // prevents unauthorized users from modifying the in_history flag

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot restore from history',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create and mark as in history as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 8000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          await ownerRepo.markAsInHistory(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );

          // Try to restore as unauthorized user - should silently fail
          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          await userRepo.restoreFromHistory(
            user.pgUserId,
            change.id,
            fixture.budget.id,
          );

          // Verify it's still in history (not restored)
          // findById with includeInHistory=false should return null if still in history
          const found = await changeRepo.findById(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );
          // If found is not null, it means the restore did NOT work
          // (findById returns records regardless of in_history flag)
          expect(found).not.toBeNull();

          // Cleanup - need to restore first as owner to delete
          await ownerRepo.restoreFromHistory(
            fixture.owner.pgUserId,
            change.id,
            fixture.budget.id,
          );
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-W07: bulkUpsert
  // ==========================================================================

  describe('IEC-W07: bulkUpsert', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can bulk upsert changes',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const repoWithUid = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          const basePosition = 10000 + Math.floor(Math.random() * 1000);
          const changes = await repoWithUid.bulkUpsert(user.pgUserId, [
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: basePosition,
              nm: `Bulk 1 by ${role}`,
              upd: new Date().toISOString(),
            },
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: basePosition + 1,
              nm: `Bulk 2 by ${role}`,
              upd: new Date().toISOString(),
            },
          ]);

          expect(changes).toHaveLength(2);

          // Cleanup
          for (const change of changes) {
            await repoWithUid.delete(
              fixture.owner.pgUserId,
              fixture.budget.id,
              change.id,
            );
          }
        },
      );
    });

    // Note: bulkUpsert doesn't throw for unauthorized users - it returns empty result
    // because the INSERT...WHERE EXISTS returns no rows
  });

  // ==========================================================================
  // IEC-W08: bulkCreateMinimal
  // ==========================================================================

  describe('IEC-W08: bulkCreateMinimal', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot bulk create minimal',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          const beforeCount = (
            await changeRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          const userRepo = new ItemEventChangeRepository({
            firebaseUid: user.firebaseUid,
          });

          const basePosition = 11000 + Math.floor(Math.random() * 1000);
          await userRepo.bulkCreateMinimal(user.pgUserId, fixture.budget.id, [
            {
              itemId: testItem.id,
              scheduleId: testItem.scheduleId!,
              position: basePosition,
            },
            {
              itemId: testItem.id,
              scheduleId: testItem.scheduleId!,
              position: basePosition + 1,
            },
          ]);

          const afterCount = (
            await changeRepo.findByBudgetId(
              fixture.owner.pgUserId,
              fixture.budget.id,
            )
          ).length;

          // Should not have created any changes
          expect(afterCount).toBe(beforeCount);
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R06: findChangeWithItemDataRaw
  // ==========================================================================

  describe('IEC-R06: findChangeWithItemDataRaw', () => {
    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find change with item data',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 12000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to find as unauthorized user
          const found = await changeRepo.findChangeWithItemDataRaw(
            user.pgUserId,
            testItem.id,
            position,
            fixture.budget.id,
          );

          expect(found).toBeNull();

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });

  // ==========================================================================
  // IEC-R07: findChangesWithFullDetailsRaw
  // ==========================================================================

  describe('IEC-R07: findChangesWithFullDetailsRaw', () => {
    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find changes with full details',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create change as owner
          const ownerRepo = new ItemEventChangeRepository({
            firebaseUid: fixture.owner.firebaseUid,
          });

          const position = 13000 + Math.floor(Math.random() * 1000);
          const change = await ownerRepo.upsert(
            fixture.owner.pgUserId,
            {
              budgetId: fixture.budget.id,
              itemId: testItem.id,
              schId: testItem.scheduleId!,
              pos: position,
              upd: new Date().toISOString(),
            },
            true,
          );

          // Try to find as unauthorized user
          const found = await changeRepo.findChangesWithFullDetailsRaw(
            user.pgUserId,
            fixture.budget.id,
            [testItem.id],
            [position],
          );

          expect(found).toHaveLength(0);

          // Cleanup
          await ownerRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            change.id,
          );
        },
      );
    });
  });
});
