/**
 * History Repository RLS Tests
 *
 * Test IDs: HST-R01 to HST-W03
 *
 * Tests all history repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (loadHistory, findByItemId, getResolvedForDateRange, getHistoryCount, findById): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (createHistoryEntry, deleteHistoryEntry, undoHistoryItem): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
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
import { HistoryRepository } from '../../src/repositories/history.repository';
import { ItemEventStatus } from '@my-eb-app/shared';

describe('History Repository RLS (HST-R01 to HST-W03)', () => {
  let fixture: RLSTestFixture;
  let historyRepo: HistoryRepository;

  // Track history entries created during tests for cleanup
  const createdHistoryIds: string[] = [];

  beforeAll(async () => {
    fixture = await createRLSTestFixture('HistoryRLS');
    historyRepo = new HistoryRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // HST-R01: loadHistory
  // ==========================================================================

  describe('HST-R01: loadHistory', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can load history',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // loadHistory should not throw and return array (possibly empty if no history yet)
          const history = await historyRepo.loadHistory(
            user.pgUserId,
            fixture.budget.id,
          );
          expect(Array.isArray(history)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot load history',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // Should throw "Access denied" error
          await expect(
            historyRepo.loadHistory(user.pgUserId, fixture.budget.id),
          ).rejects.toThrow(/access denied/i);
        },
      );
    });
  });

  // ==========================================================================
  // HST-R02: findByItemId
  // ==========================================================================

  describe('HST-R02: findByItemId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find history by item ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // Should return array (possibly empty if no history for this item)
          const history = await historyRepo.findByItemId(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          expect(Array.isArray(history)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find history by item ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // RLS should return empty array (no access to item's history)
          const history = await historyRepo.findByItemId(
            user.pgUserId,
            fixture.items[0].id,
            fixture.budget.id,
          );
          expect(history).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // HST-R03: getResolvedForDateRange
  // ==========================================================================

  describe('HST-R03: getResolvedForDateRange', () => {
    const startDate = new Date('2024-01-01');
    const endDate = new Date('2024-12-31');

    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can get resolved history for date range',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // Should return array (possibly empty if no resolved history in range)
          const history = await historyRepo.getResolvedForDateRange(
            user.pgUserId,
            fixture.budget.id,
            startDate,
            endDate,
          );
          expect(Array.isArray(history)).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot get resolved history for date range',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // RLS should return empty array
          const history = await historyRepo.getResolvedForDateRange(
            user.pgUserId,
            fixture.budget.id,
            startDate,
            endDate,
          );
          expect(history).toHaveLength(0);
        },
      );
    });
  });

  // ==========================================================================
  // HST-R04: getHistoryCount
  // ==========================================================================

  describe('HST-R04: getHistoryCount', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can get history count',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // Should return number (possibly 0 if no history)
          const count = await historyRepo.getHistoryCount(
            user.pgUserId,
            fixture.budget.id,
          );
          expect(typeof count).toBe('number');
          expect(count).toBeGreaterThanOrEqual(0);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s gets zero history count',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // RLS should return 0 (no access to budget's history)
          const count = await historyRepo.getHistoryCount(
            user.pgUserId,
            fixture.budget.id,
          );
          expect(count).toBe(0);
        },
      );
    });
  });

  // ==========================================================================
  // HST-R05: findById
  // ==========================================================================

  describe('HST-R05: findById', () => {
    let testHistoryId: string;

    // Create a history entry to test findById
    beforeAll(async () => {
      const testItem = fixture.items[0];
      testHistoryId = await historyRepo.createHistoryEntry(
        fixture.owner.pgUserId,
        fixture.budget.id,
        {
          id: `findById-test-${Date.now()}`,
          schId: testItem.scheduleId!,
          pos: 9000 + Math.floor(Math.random() * 1000),
          dueOn: new Date(),
          amt: 123,
          item: {
            id: testItem.id,
            nm: testItem.nm,
            cat: testItem.cat,
            act: testItem.act,
          },
        },
        ItemEventStatus.Resolved,
        { skipSSE: true },
      );
      createdHistoryIds.push(testHistoryId);
    });

    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find history by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const historyItem = await historyRepo.findById(
            user.pgUserId,
            fixture.budget.id,
            testHistoryId,
          );
          expect(historyItem).not.toBeNull();
          expect(historyItem?.id).toBe(testHistoryId);
          // Verify complete data is returned (including fields needed for undo)
          expect(historyItem?.schHash).toBeDefined();
          expect(historyItem?.schId).toBeDefined();
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find history by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          // RLS should return null (no access to history item)
          const historyItem = await historyRepo.findById(
            user.pgUserId,
            fixture.budget.id,
            testHistoryId,
          );
          expect(historyItem).toBeNull();
        },
      );
    });

    it('returns null for non-existent history ID', async () => {
      const historyItem = await historyRepo.findById(
        fixture.owner.pgUserId,
        fixture.budget.id,
        '00000000-0000-0000-0000-000000000000', // Non-existent UUID
      );
      expect(historyItem).toBeNull();
    });
  });

  // ==========================================================================
  // HST-W01: createHistoryEntry
  // ==========================================================================

  describe('HST-W01: createHistoryEntry', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can create history entry',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create a history entry
          const historyId = await historyRepo.createHistoryEntry(
            user.pgUserId,
            fixture.budget.id,
            {
              id: `test-event-${role}-${Date.now()}`,
              schId: testItem.scheduleId!, // Using schedule ID from item
              pos: 1000 + Math.floor(Math.random() * 1000), // Random position to avoid conflicts
              dueOn: new Date(),
              amt: 100,
              item: {
                id: testItem.id,
                nm: testItem.nm,
                cat: testItem.cat,
                act: testItem.act,
              },
            },
            ItemEventStatus.Resolved,
            { skipSSE: true },
          );

          expect(historyId).toBeDefined();
          expect(typeof historyId).toBe('string');

          // Track for cleanup
          createdHistoryIds.push(historyId);
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot create history entry',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Attempt to create history entry should throw
          await expect(
            historyRepo.createHistoryEntry(
              user.pgUserId,
              fixture.budget.id,
              {
                id: `unauthorized-event-${role}-${Date.now()}`,
                schId: testItem.scheduleId!,
                pos: 2000 + Math.floor(Math.random() * 1000),
                dueOn: new Date(),
                amt: 9999,
                item: {
                  id: testItem.id,
                  nm: testItem.nm,
                  cat: testItem.cat,
                  act: testItem.act,
                },
              },
              ItemEventStatus.Resolved,
              { skipSSE: true },
            ),
          ).rejects.toThrow(/access denied/i);
        },
      );
    });
  });

  // ==========================================================================
  // HST-W02: deleteHistoryEntry
  // ==========================================================================

  describe('HST-W02: deleteHistoryEntry', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can delete history entry',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create a history entry to delete
          const historyId = await historyRepo.createHistoryEntry(
            fixture.owner.pgUserId, // Create as owner to ensure it exists
            fixture.budget.id,
            {
              id: `delete-test-${role}-${Date.now()}`,
              schId: testItem.scheduleId!,
              pos: 3000 + Math.floor(Math.random() * 1000),
              dueOn: new Date(),
              amt: 50,
              item: {
                id: testItem.id,
                nm: testItem.nm,
                cat: testItem.cat,
                act: testItem.act,
              },
            },
            ItemEventStatus.Deleted, // Use Deleted status to avoid balance updates
            { skipSSE: true },
          );

          // Delete as the role being tested
          await historyRepo.deleteHistoryEntry(
            user.pgUserId,
            historyId,
            fixture.budget.id,
          );

          // Verify deletion by checking count for this history ID
          const history = await historyRepo.findByItemId(
            fixture.owner.pgUserId,
            testItem.id,
            fixture.budget.id,
          );
          const found = history.find((h) => h.id === historyId);
          expect(found).toBeUndefined();
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot delete history entry',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create a history entry to try to delete
          const historyId = await historyRepo.createHistoryEntry(
            fixture.owner.pgUserId,
            fixture.budget.id,
            {
              id: `nodelete-test-${role}-${Date.now()}`,
              schId: testItem.scheduleId!,
              pos: 4000 + Math.floor(Math.random() * 1000),
              dueOn: new Date(),
              amt: 75,
              item: {
                id: testItem.id,
                nm: testItem.nm,
                cat: testItem.cat,
                act: testItem.act,
              },
            },
            ItemEventStatus.Deleted,
            { skipSSE: true },
          );

          // Track for cleanup
          createdHistoryIds.push(historyId);

          // Attempt to delete should throw
          await expect(
            historyRepo.deleteHistoryEntry(
              user.pgUserId,
              historyId,
              fixture.budget.id,
            ),
          ).rejects.toThrow(/not found|access denied/i);

          // Verify it still exists
          const history = await historyRepo.findByItemId(
            fixture.owner.pgUserId,
            testItem.id,
            fixture.budget.id,
          );
          const found = history.find((h) => h.id === historyId);
          expect(found).toBeDefined();
        },
      );
    });
  });

  // ==========================================================================
  // HST-W03: undoHistoryItem
  // Note: This is a complex operation that requires specific setup.
  // Testing RLS access control - the actual undo logic is tested elsewhere.
  // ==========================================================================

  describe('HST-W03: undoHistoryItem', () => {
    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot undo history item',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const testItem = fixture.items[0];

          // Create a history entry to try to undo
          const historyId = await historyRepo.createHistoryEntry(
            fixture.owner.pgUserId,
            fixture.budget.id,
            {
              id: `undo-test-${role}-${Date.now()}`,
              schId: testItem.scheduleId!,
              pos: 5000 + Math.floor(Math.random() * 1000),
              dueOn: new Date(),
              amt: 100,
              item: {
                id: testItem.id,
                nm: testItem.nm,
                cat: testItem.cat,
                act: testItem.act,
              },
            },
            ItemEventStatus.Resolved,
            { skipSSE: true },
          );

          // Track for cleanup
          createdHistoryIds.push(historyId);

          // Attempt to undo should throw access denied
          await expect(
            historyRepo.undoHistoryItem(
              user.pgUserId,
              fixture.budget.id,
              historyId,
              false,
            ),
          ).rejects.toThrow(/not found|access denied/i);
        },
      );
    });

    // Note: Testing write-allowed roles for undoHistoryItem is complex because
    // it requires properly set up schedule hashes, positions, etc.
    // The RLS layer is still tested - if you can't even access the history record,
    // the operation fails. Full undo logic tests are in separate test files.
  });
});
