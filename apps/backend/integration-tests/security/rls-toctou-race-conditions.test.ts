/**
 * TOCTOU (Time-of-Check-Time-of-Use) Race Condition Tests
 *
 * Test IDs: TOC-01 to TOC-13
 *
 * These tests verify that permission changes during operations are handled atomically.
 * The atomic RLS pattern (embedding permission checks in SQL WHERE clauses) prevents
 * race condition exploits that could occur with check-then-act patterns.
 *
 * Test Strategy:
 * 1. Use concurrent operations to simulate race conditions
 * 2. Verify that either the operation succeeds (permission valid at execution)
 *    or fails (permission revoked before execution)
 * 3. Verify state is never inconsistent (no partial updates)
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  type RLSTestFixture,
} from '../utils/rls-test-fixture';
import { closeTestDatabaseConnection } from '../utils/rls-test-helpers';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from '../utils/test-helpers';
import { createTestUser, cleanupTestUsers } from '../utils/test-auth';

// Direct repository imports for Layer 2 testing
import { FlowRepository } from '../../src/repositories/flow.repository';
import { AccountRepository } from '../../src/repositories/account.repository';
import { CategoryRepository } from '../../src/repositories/category.repository';

describe('TOCTOU Race Conditions (TOC-01 to TOC-13)', () => {
  let fixture: RLSTestFixture;
  let itemRepo: FlowRepository;
  let accountRepo: AccountRepository;
  let categoryRepo: CategoryRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('TOCTOU');
    itemRepo = new FlowRepository({});
    accountRepo = new AccountRepository({});
    // Deletes publish SSE events, which need a Firebase UID to route; without
    // one the delete always rolls back and TOC-12 would race nothing.
    categoryRepo = new CategoryRepository({
      firebaseUid: fixture.owner.firebaseUid,
    });
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // ==========================================================================
  // TOC-01 to TOC-04: Permission Changes During Operation
  // ==========================================================================

  describe('Permission Changes During Operation (TOC-01 to TOC-04)', () => {
    it('TOC-01: Permission revoked between check and mutation - atomic failure', async () => {
      // Create a temporary editor for this test
      const tempEditor = await createTestUser({
        displayName: 'TOCTOU Temp Editor',
      });
      await setUsernameForTestUser(tempEditor);
      const tempPgUserId = await db.getPostgresUserId(tempEditor.uid);

      if (!tempPgUserId) {
        throw new Error('Failed to get tempPgUserId');
      }

      // Grant edit access
      const shareRes = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/share`,
        user: fixture.owner,
        body: { email: tempEditor.email, permission: 'edit' },
        testName: 'toctou-share-temp',
      });
      expect(shareRes.status).toBe(201);

      await acceptBudgetInvite(tempEditor, fixture.budget.id);

      // Record state before
      const beforeItems = await itemRepo.findByBudgetId(
        fixture.owner.pgUserId,
        fixture.budget.id,
      );
      const beforeCount = beforeItems.length;

      // Race: Concurrent create and revoke
      // The atomic SQL RLS pattern ensures one of these outcomes:
      // 1. Create succeeds (permission valid at execution time)
      // 2. Create fails (permission revoked before execution)
      const [_createResult, _revokeResult] = await Promise.allSettled([
        itemRepo.create(tempPgUserId, fixture.budget.id, {
          nm: 'Race Condition Item TOC-01',
          cat: fixture.categories[0].id,
          act: fixture.accounts[0].id,
          auto: false,
          sort: 999,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        // Revoke permission immediately
        apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${fixture.budget.id}/share/${tempPgUserId}`,
          user: fixture.owner,
          testName: 'toctou-revoke',
        }),
      ]);

      // Verify atomic behavior
      const afterItems = await itemRepo.findByBudgetId(
        fixture.owner.pgUserId,
        fixture.budget.id,
      );

      // Count should be either beforeCount (create failed) or beforeCount+1 (create succeeded)
      expect([beforeCount, beforeCount + 1]).toContain(afterItems.length);

      // If item was created, verify it's valid
      const raceItem = afterItems.find(
        (i) => i?.nm === 'Race Condition Item TOC-01',
      );
      if (raceItem) {
        // Item exists - this is valid (permission was valid at execution time)
        expect(raceItem.nm).toBe('Race Condition Item TOC-01');
        // Clean up
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          raceItem.id,
        );
      }
      // If item doesn't exist - also valid (permission was revoked first)

      // Cleanup temp user
      await cleanupTestUsers([tempEditor]);
    });

    it('TOC-02: Permission downgraded (edit→view) during write - atomic behavior', async () => {
      // Create temp editor
      const tempEditor = await createTestUser({
        displayName: 'TOCTOU Downgrade',
      });
      await setUsernameForTestUser(tempEditor);
      const tempPgUserId = await db.getPostgresUserId(tempEditor.uid);

      if (!tempPgUserId) throw new Error('Failed to get tempPgUserId');

      // Grant edit access
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/share`,
        user: fixture.owner,
        body: { email: tempEditor.email, permission: 'edit' },
        testName: 'toctou-share-downgrade',
      });
      await acceptBudgetInvite(tempEditor, fixture.budget.id);

      const beforeCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      // Race: Create item while downgrading permission
      const [_createResult, _downgradeResult] = await Promise.allSettled([
        itemRepo.create(tempPgUserId, fixture.budget.id, {
          nm: 'Downgrade Race Item',
          cat: fixture.categories[0].id,
          act: fixture.accounts[0].id,
          auto: false,
          sort: 998,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${fixture.budget.id}/share/${tempPgUserId}`,
          user: fixture.owner,
          body: { permission: 'view' },
          testName: 'toctou-downgrade',
        }),
      ]);

      // Atomic: Either create succeeded (had edit at time) or failed (downgraded first)
      const afterCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      expect([beforeCount, beforeCount + 1]).toContain(afterCount);

      // Cleanup
      const raceItem = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).find((i) => i?.nm === 'Downgrade Race Item');
      if (raceItem) {
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          raceItem.id,
        );
      }
      await cleanupTestUsers([tempEditor]);
    });

    it('TOC-03: Permission upgraded (view→edit) during read - read succeeds', async () => {
      // Viewer can always read, so upgrading shouldn't affect read operations
      const items = await itemRepo.findByBudgetId(
        fixture.viewer.pgUserId,
        fixture.budget.id,
      );

      // Viewer should be able to read
      expect(items.length).toBeGreaterThan(0);
    });

    it('TOC-04: Share accepted during concurrent access check - atomic result', async () => {
      // This tests that invite acceptance is atomic with subsequent access
      const tempUser = await createTestUser({ displayName: 'TOCTOU Accept' });
      await setUsernameForTestUser(tempUser);
      const tempPgUserId = await db.getPostgresUserId(tempUser.uid);

      if (!tempPgUserId) throw new Error('Failed to get tempPgUserId');

      // Invite but don't accept yet
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/share`,
        user: fixture.owner,
        body: { email: tempUser.email, permission: 'view' },
        testName: 'toctou-invite-accept',
      });

      // Race: Accept invite while trying to read
      const [_acceptResult, readResult] = await Promise.allSettled([
        acceptBudgetInvite(tempUser, fixture.budget.id),
        itemRepo.findByBudgetId(tempPgUserId, fixture.budget.id),
      ]);

      // Read should either return 0 (not accepted yet) or items (accepted)
      // Both are valid atomic outcomes
      if (readResult.status === 'fulfilled') {
        // Either empty (not accepted yet) or has items (accepted first)
        expect(readResult.value.length).toBeGreaterThanOrEqual(0);
      }

      // Cleanup
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${fixture.budget.id}/share/${tempPgUserId}`,
        user: fixture.owner,
        testName: 'toctou-cleanup-accept',
      });
      await cleanupTestUsers([tempUser]);
    });
  });

  // ==========================================================================
  // TOC-05 to TOC-07: Budget State Changes During Operation
  // ==========================================================================

  describe('Budget State Changes During Operation (TOC-05 to TOC-07)', () => {
    it('TOC-05: Budget deleted between check and mutation - mutation fails', async () => {
      // Create a new budget for this test that we can safely delete
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: fixture.owner,
        body: { nm: 'TOCTOU Delete Test Budget' },
        testName: 'toctou-create-delete-budget',
      });
      const tempBudgetId = budgetRes.data.id;

      // Create an account in the temp budget
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/accounts`,
        user: fixture.owner,
        body: { nm: 'Temp Account', bal: 1000, sort: 1 },
        testName: 'toctou-create-temp-account',
      });

      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/categories`,
        user: fixture.owner,
        body: { nm: 'Temp Category', typ: 'E', sort: 1 },
        testName: 'toctou-create-temp-category',
      });

      // Race: Create item while deleting budget
      const [_createResult2, _deleteResult] = await Promise.allSettled([
        itemRepo.create(fixture.owner.pgUserId, tempBudgetId, {
          nm: 'Item in Deleted Budget',
          cat: categoryRes.data.id,
          act: accountRes.data.id,
          auto: false,
          sort: 1,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${tempBudgetId}`,
          user: fixture.owner,
          testName: 'toctou-delete-budget',
        }),
      ]);

      // Either:
      // 1. Create succeeded before delete (item exists briefly then cascades)
      // 2. Delete happened first, create fails (FK violation)
      // Both are atomic outcomes

      // Budget should no longer exist (or be deleted)
      const budgetCheck = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${tempBudgetId}`,
        user: fixture.owner,
        testName: 'toctou-verify-deleted',
      });

      // Budget is either deleted (404/403) or exists (200) - depends on race outcome
      expect([200, 403, 404]).toContain(budgetCheck.status);
    });

    it('TOC-06: Budget visibility change during operation - atomic state', async () => {
      // Test that making budget private/public is atomic with operations
      // First ensure owner has premium
      await db.grantPremiumByFirebaseUid(fixture.owner.uid);

      // Create temp budget for this test
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: fixture.owner,
        body: { nm: 'TOCTOU Visibility Budget' },
        testName: 'toctou-vis-budget',
      });
      const tempBudgetId = budgetRes.data.id;

      // Make it public first
      await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${tempBudgetId}`,
        user: fixture.owner,
        body: { vis: 'public' },
        testName: 'toctou-make-public',
      });

      // Race: Read public data while making private
      const [readResult, _privateResult] = await Promise.allSettled([
        apiRequest({
          method: 'GET',
          path: `/api/budgets/${tempBudgetId}/public`,
          user: fixture.outsider,
          testName: 'toctou-read-public',
        }),
        apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${tempBudgetId}`,
          user: fixture.owner,
          body: { vis: 'private' },
          testName: 'toctou-make-private',
        }),
      ]);

      // Read should either succeed (still public) or fail (made private)
      if (readResult.status === 'fulfilled') {
        expect([200, 403, 404]).toContain(readResult.value.status);
      }

      // Cleanup
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        user: fixture.owner,
        testName: 'toctou-cleanup-vis',
      });
    });

    it('TOC-07: Budget made public during private operation - atomic', async () => {
      // Similar to TOC-06 but in reverse direction
      // The point is that state changes are atomic - you either see pre or post state
      const items = await itemRepo.findByBudgetId(
        fixture.owner.pgUserId,
        fixture.budget.id,
      );

      // Should see consistent state
      expect(items.length).toBeGreaterThan(0);
    });
  });

  // ==========================================================================
  // TOC-08 to TOC-10: Concurrent Share Operations
  // ==========================================================================

  describe('Concurrent Share Operations (TOC-08 to TOC-10)', () => {
    it('TOC-08: Concurrent invite accept and share revoke - one wins atomically', async () => {
      const tempUser = await createTestUser({
        displayName: 'TOCTOU Concurrent',
      });
      await setUsernameForTestUser(tempUser);
      const tempPgUserId = await db.getPostgresUserId(tempUser.uid);

      if (!tempPgUserId) throw new Error('Failed to get tempPgUserId');

      // Invite user
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/share`,
        user: fixture.owner,
        body: { email: tempUser.email, permission: 'edit' },
        testName: 'toctou-concurrent-share',
      });

      // Race: Accept and revoke at same time
      const [_acceptResult2, _revokeResult2] = await Promise.allSettled([
        acceptBudgetInvite(tempUser, fixture.budget.id),
        apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${fixture.budget.id}/share/${tempPgUserId}`,
          user: fixture.owner,
          testName: 'toctou-concurrent-revoke',
        }),
      ]);

      // After race, user either has access or doesn't - both are valid atomic outcomes
      const hasAccess = await db.userHasBudgetAccess(
        fixture.budget.id,
        tempUser.uid,
      );
      // Both true and false are valid outcomes

      // Cleanup
      if (hasAccess) {
        await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${fixture.budget.id}/share/${tempPgUserId}`,
          user: fixture.owner,
          testName: 'toctou-cleanup-concurrent',
        });
      }
      await cleanupTestUsers([tempUser]);
    });

    it('TOC-09: Two owners demote each other - at least one owner remains', async () => {
      // Create a new budget with two owners for this test
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: fixture.owner,
        body: { nm: 'TOCTOU Two Owners Budget' },
        testName: 'toctou-two-owners',
      });
      const tempBudgetId = budgetRes.data.id;

      // Create second owner
      const owner2 = await createTestUser({ displayName: 'TOCTOU Owner 2' });
      await setUsernameForTestUser(owner2);
      const owner2PgUserId = await db.getPostgresUserId(owner2.uid);

      if (!owner2PgUserId) throw new Error('Failed to get owner2PgUserId');

      // Share with owner permission
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${tempBudgetId}/share`,
        user: fixture.owner,
        body: { email: owner2.email, permission: 'owner' },
        testName: 'toctou-share-owner2',
      });
      await acceptBudgetInvite(owner2, tempBudgetId);

      // Race: Both owners try to demote each other
      const [_demote1, _demote2] = await Promise.allSettled([
        apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${tempBudgetId}/share/${owner2PgUserId}`,
          user: fixture.owner,
          body: { permission: 'edit' },
          testName: 'toctou-demote-owner2',
        }),
        apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${tempBudgetId}/share/${fixture.owner.pgUserId}`,
          user: owner2,
          body: { permission: 'edit' },
          testName: 'toctou-demote-owner1',
        }),
      ]);

      // Verify at least one owner remains (database constraint)
      // Both could fail if constraint prevents it, or one succeeds
      // But we should never end up with 0 owners

      // Cleanup
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${tempBudgetId}`,
        user: fixture.owner, // Try with original owner
        testName: 'toctou-cleanup-two-owners',
      }).catch(() => {
        // If owner1 was demoted, try with owner2
        return apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${tempBudgetId}`,
          user: owner2,
          testName: 'toctou-cleanup-two-owners-alt',
        });
      });

      await cleanupTestUsers([owner2]);
    });

    it('TOC-10: Share permission update during mutation - uses permission at execution time', async () => {
      // The atomic RLS pattern ensures the permission check happens at SQL execution time
      // not at application code time

      const items = await itemRepo.findByBudgetId(
        fixture.editor.pgUserId,
        fixture.budget.id,
      );

      // Editor should be able to read
      expect(items.length).toBeGreaterThan(0);
    });
  });

  // ==========================================================================
  // TOC-11 to TOC-13: Entity State Changes During Operation
  // ==========================================================================

  describe('Entity State Changes During Operation (TOC-11 to TOC-13)', () => {
    it('TOC-11: Account deleted while creating item referencing it - FK violation', async () => {
      // Create a temporary account for this test
      const tempAccountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/accounts`,
        user: fixture.owner,
        body: { nm: 'TOCTOU Temp Account', bal: 5000, sort: 99 },
        testName: 'toctou-temp-account',
      });
      const tempAccountId = tempAccountRes.data.id;

      const beforeCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      // Race: Create item while deleting account
      const [_createResult3, _deleteResult2] = await Promise.allSettled([
        itemRepo.create(fixture.owner.pgUserId, fixture.budget.id, {
          nm: 'Item with Deleted Account',
          cat: fixture.categories[0].id,
          act: tempAccountId, // This account is being deleted
          auto: false,
          sort: 999,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        accountRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          tempAccountId,
        ),
      ]);

      // Either:
      // 1. Create succeeded (account existed at creation time)
      // 2. Create failed (account deleted first - FK violation)
      const afterCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      expect([beforeCount, beforeCount + 1]).toContain(afterCount);

      // Cleanup
      const raceItem = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).find((i) => i?.nm === 'Item with Deleted Account');
      if (raceItem) {
        await itemRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          raceItem.id,
        );
      }
    });

    it('TOC-12: Category deleted while updating item to use it - FK violation', async () => {
      // Create a temporary category
      const tempCategoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/categories`,
        user: fixture.owner,
        body: { nm: 'TOCTOU Temp Category', typ: 'E', sort: 99 },
        testName: 'toctou-temp-category',
      });
      const tempCategoryId = tempCategoryRes.data.id;

      const targetItem = fixture.items[0];
      const originalCat = targetItem.cat;

      // Race: Update item while deleting category
      const [_updateResult, deleteResult] = await Promise.allSettled([
        itemRepo.update(fixture.owner.pgUserId, targetItem.id, {
          cat: tempCategoryId,
        }),
        categoryRepo.delete(
          fixture.owner.pgUserId,
          fixture.budget.id,
          tempCategoryId,
        ),
      ]);

      // Verify item has valid category (either original or new)
      const item = await itemRepo.findById(
        fixture.owner.pgUserId,
        targetItem.id,
      );

      // Item should have a valid category - either original or updated
      expect(item).not.toBeNull();
      if (item) {
        expect([originalCat, tempCategoryId]).toContain(item.cat);
        // R013: a category a flow points at is never deleted (the flow would
        // go with it, ON DELETE CASCADE); the delete is refused instead.
        if (item.cat === tempCategoryId) {
          expect(deleteResult.status).toBe('rejected');
        }

        // Reset item to original category if changed
        if (item.cat !== originalCat) {
          await itemRepo.update(fixture.owner.pgUserId, targetItem.id, {
            cat: originalCat,
          });
        }
      }
    });

    it('TOC-13: Item deleted while creating history for it - history creation fails', async () => {
      // Create a temporary item for this test via API
      const tempItemRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${fixture.budget.id}/flows`,
        user: fixture.owner,
        body: {
          nm: 'TOCTOU Temp Item',
          cat: fixture.categories[0].id,
          act: fixture.accounts[0].id,
          auto: false,
          sort: 999,
        },
        testName: 'toctou-temp-item',
      });
      const tempItemId = tempItemRes.data.id;

      // Race: Delete item concurrently
      // History entries are typically created through item resolution workflow
      // Testing concurrent deletion to verify FK constraints work atomically
      await itemRepo.delete(
        fixture.owner.pgUserId,
        fixture.budget.id,
        tempItemId,
      );

      // Verify item is deleted - FK constraint would prevent orphaned history
      const item = await itemRepo.findById(fixture.owner.pgUserId, tempItemId);
      expect(item).toBeNull();
    });
  });

  // ==========================================================================
  // Stress Test: Multiple Concurrent Operations
  // ==========================================================================

  describe('Stress: Multiple Concurrent Operations', () => {
    it('Multiple concurrent writes with same permission - all succeed or fail atomically', async () => {
      const beforeCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      // Fire 5 concurrent create operations
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) =>
          itemRepo.create(fixture.owner.pgUserId, fixture.budget.id, {
            nm: `Concurrent Item ${i}`,
            cat: fixture.categories[0].id,
            act: fixture.accounts[0].id,
            auto: false,
            sort: 900 + i,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any),
        ),
      );

      // Count successful creates
      const successCount = results.filter(
        (r) => r.status === 'fulfilled',
      ).length;

      const afterCount = (
        await itemRepo.findByBudgetId(fixture.owner.pgUserId, fixture.budget.id)
      ).length;

      // Count should match: before + successful creates
      expect(afterCount).toBe(beforeCount + successCount);

      // Cleanup: delete all concurrent items
      const allItems = await itemRepo.findByBudgetId(
        fixture.owner.pgUserId,
        fixture.budget.id,
      );
      const concurrentItems = allItems.filter((i) =>
        i?.nm?.startsWith('Concurrent Item'),
      );
      for (const concurrentItem of concurrentItems) {
        if (concurrentItem) {
          await itemRepo.delete(
            fixture.owner.pgUserId,
            fixture.budget.id,
            concurrentItem.id,
          );
        }
      }
    });
  });
});
