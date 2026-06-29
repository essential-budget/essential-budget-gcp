/**
 * Budget Repository RLS Tests
 *
 * Test IDs: BGT-R01 to BGT-P06
 *
 * Tests all budget repository operations across all permission levels:
 * - owner, editor, viewer: accepted shares with different permissions
 * - pending, rejected, revoked, outsider: no valid access
 *
 * Permission Matrix:
 * - Read (findByUserId, findById, userHasAccess, canAccess, getUserPermission, getBudgetShares): owner, editor, viewer ✅ | pending, rejected, revoked, outsider ❌
 * - Write (update, updateUserBudgetSort): owner, editor ✅ | viewer, pending, rejected, revoked, outsider ❌
 * - Owner-only (delete, share*, makePublic/Private/Shared): owner ✅ | editor, viewer, pending, rejected, revoked, outsider ❌
 *
 * Note: Budget create() is user-scoped (any user can create their own budget), not budget-scoped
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
import { BudgetRepository } from '../../src/repositories/budget.repository';

describe('Budget Repository RLS (BGT-R01 to BGT-P06)', () => {
  let fixture: RLSTestFixture;
  let budgetRepo: BudgetRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('BudgetRLS');
    budgetRepo = new BudgetRepository({});
  });

  afterAll(async () => {
    await cleanupRLSTestFixture(fixture);
    await closeTestDatabaseConnection();
  });

  // Helper to get user by permission level
  const getUser = (permission: PermissionLevel) => fixture[permission];

  // ==========================================================================
  // BGT-R01: findByUserId
  // ==========================================================================

  describe('BGT-R01: findByUserId', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find budgets they have access to',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const budgets = await budgetRepo.findByUserId(user.pgUserId);

          // User should see the test budget in their list
          const testBudget = budgets.find((b) => b.id === fixture.budget.id);
          expect(testBudget).toBeDefined();
          expect(testBudget?.perm).toBe(
            role === 'owner' ? 'owner' : role === 'editor' ? 'edit' : 'view',
          );
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot see the budget in their list',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const budgets = await budgetRepo.findByUserId(user.pgUserId);

          // User should NOT see the test budget in their list
          const testBudget = budgets.find((b) => b.id === fixture.budget.id);
          expect(testBudget).toBeUndefined();
        },
      );
    });
  });

  // ==========================================================================
  // BGT-R02: findById
  // ==========================================================================

  describe('BGT-R02: findById', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can find budget by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const budget = await budgetRepo.findById(
            fixture.budget.id,
            user.pgUserId,
          );

          expect(budget).not.toBeNull();
          expect(budget?.id).toBe(fixture.budget.id);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot find budget by ID',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const budget = await budgetRepo.findById(
            fixture.budget.id,
            user.pgUserId,
          );

          // findById with forUserId returns null if user doesn't have access
          expect(budget).toBeNull();
        },
      );
    });
  });

  // ==========================================================================
  // BGT-R03: userHasAccess
  // ==========================================================================

  describe('BGT-R03: userHasAccess', () => {
    describe('Allowed: owner, editor, viewer', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s has access to budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const hasAccess = await budgetRepo.userHasAccess(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(hasAccess).toBe(true);
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s does not have access',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const hasAccess = await budgetRepo.userHasAccess(
            user.pgUserId,
            fixture.budget.id,
          );

          expect(hasAccess).toBe(false);
        },
      );
    });
  });

  // ==========================================================================
  // BGT-R04: canAccess
  // ==========================================================================

  describe('BGT-R04: canAccess', () => {
    describe('View permission', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can view budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const canView = await budgetRepo.canAccess(
            user.pgUserId,
            fixture.budget.id,
            'view',
          );

          expect(canView).toBe(true);
        },
      );

      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot view budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const canView = await budgetRepo.canAccess(
            user.pgUserId,
            fixture.budget.id,
            'view',
          );

          expect(canView).toBe(false);
        },
      );
    });

    describe('Edit permission', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can edit budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const canEdit = await budgetRepo.canAccess(
            user.pgUserId,
            fixture.budget.id,
            'edit',
          );

          expect(canEdit).toBe(true);
        },
      );

      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot edit budget',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const canEdit = await budgetRepo.canAccess(
            user.pgUserId,
            fixture.budget.id,
            'edit',
          );

          expect(canEdit).toBe(false);
        },
      );
    });

    describe('Owner permission', () => {
      it('owner has owner permission', async () => {
        const canOwn = await budgetRepo.canAccess(
          fixture.owner.pgUserId,
          fixture.budget.id,
          'owner',
        );
        expect(canOwn).toBe(true);
      });

      it.each(PERMISSION_MATRIX.ownerDenied)(
        '%s does not have owner permission',
        async (role: PermissionLevel) => {
          const user = getUser(role);
          const canOwn = await budgetRepo.canAccess(
            user.pgUserId,
            fixture.budget.id,
            'owner',
          );

          expect(canOwn).toBe(false);
        },
      );
    });
  });

  // ==========================================================================
  // BGT-R05: getUserPermission
  // ==========================================================================

  describe('BGT-R05: getUserPermission', () => {
    it('owner gets owner permission', async () => {
      const perm = await budgetRepo.getUserPermission(
        fixture.owner.pgUserId,
        fixture.budget.id,
      );
      expect(perm).toBe('owner');
    });

    it('editor gets edit permission', async () => {
      const perm = await budgetRepo.getUserPermission(
        fixture.editor.pgUserId,
        fixture.budget.id,
      );
      expect(perm).toBe('edit');
    });

    it('viewer gets view permission', async () => {
      const perm = await budgetRepo.getUserPermission(
        fixture.viewer.pgUserId,
        fixture.budget.id,
      );
      expect(perm).toBe('view');
    });

    it.each(PERMISSION_MATRIX.readDenied)(
      '%s gets view (default) permission',
      async (role: PermissionLevel) => {
        const user = getUser(role);
        // Users without access get 'view' as default (though they can't actually access)
        const perm = await budgetRepo.getUserPermission(
          user.pgUserId,
          fixture.budget.id,
        );
        expect(perm).toBe('view');
      },
    );
  });

  // ==========================================================================
  // BGT-R06: getBudgetShares
  // ==========================================================================

  describe('BGT-R06: getBudgetShares', () => {
    it('returns shares for the budget', async () => {
      // Owner should be able to see all shares
      const shares = await budgetRepo.getBudgetShares(fixture.budget.id);

      // Should include owner, editor, viewer (and possibly pending if not rejected)
      expect(shares.length).toBeGreaterThanOrEqual(3);
    });

    it('can filter shares by user ID', async () => {
      const shares = await budgetRepo.getBudgetShares(
        fixture.budget.id,
        fixture.editor.pgUserId,
      );

      expect(shares.length).toBe(1);
      expect(shares[0].shared_with_user_id).toBe(fixture.editor.pgUserId);
    });
  });

  // ==========================================================================
  // BGT-R07: getAcceptedShare
  // ==========================================================================

  describe('BGT-R07: getAcceptedShare', () => {
    it.each(PERMISSION_MATRIX.readAllowed)(
      '%s has accepted share',
      async (role: PermissionLevel) => {
        const user = getUser(role);
        const share = await budgetRepo.getAcceptedShare(
          fixture.budget.id,
          user.pgUserId,
        );

        expect(share).not.toBeNull();
        expect(share?.permission).toBeDefined();
      },
    );

    it.each(PERMISSION_MATRIX.readDenied)(
      '%s has no accepted share',
      async (role: PermissionLevel) => {
        const user = getUser(role);
        const share = await budgetRepo.getAcceptedShare(
          fixture.budget.id,
          user.pgUserId,
        );

        expect(share).toBeNull();
      },
    );
  });

  // ==========================================================================
  // BGT-W01: update
  // ==========================================================================

  describe('BGT-W01: update', () => {
    describe('Allowed: owner, editor', () => {
      it.each(PERMISSION_MATRIX.writeAllowed)(
        '%s can update budget name',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Store original name
          const originalBudget = await budgetRepo.findById(
            fixture.budget.id,
            fixture.owner.pgUserId,
          );
          const originalName = originalBudget?.nm;

          // Create repo with firebaseUid for SSE events
          const repoWithUid = new BudgetRepository({
            firebaseUid: user.firebaseUid,
          });

          // Update name
          const newName = `Updated by ${role} ${Date.now()}`;
          await repoWithUid.update(user.pgUserId, fixture.budget.id, {
            nm: newName,
          });

          // Verify update
          const updatedBudget = await budgetRepo.findById(
            fixture.budget.id,
            fixture.owner.pgUserId,
          );
          expect(updatedBudget?.nm).toBe(newName);

          // Restore original name
          await repoWithUid.update(fixture.owner.pgUserId, fixture.budget.id, {
            nm: originalName,
          });
        },
      );
    });

    describe('Denied: viewer, pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.writeDenied)(
        '%s cannot update budget name',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Store original name
          const originalBudget = await budgetRepo.findById(
            fixture.budget.id,
            fixture.owner.pgUserId,
          );
          const originalName = originalBudget?.nm;

          // Create repo with firebaseUid
          const repoWithUid = new BudgetRepository({
            firebaseUid: user.firebaseUid,
          });

          // Attempt update (should fail)
          try {
            await repoWithUid.update(user.pgUserId, fixture.budget.id, {
              nm: `Hacked by ${role}`,
            });
          } catch {
            // Expected to throw for unauthorized users
          }

          // Verify name unchanged
          const budget = await budgetRepo.findById(
            fixture.budget.id,
            fixture.owner.pgUserId,
          );
          expect(budget?.nm).toBe(originalName);
        },
      );
    });
  });

  // ==========================================================================
  // BGT-W02: updateUserBudgetSort
  // ==========================================================================

  describe('BGT-W02: updateUserBudgetSort', () => {
    describe('Allowed: owner, editor, viewer (view access required)', () => {
      it.each(PERMISSION_MATRIX.readAllowed)(
        '%s can update their own budget sort order',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Should not throw - any user with view access can set their own sort
          await expect(
            budgetRepo.updateUserBudgetSort(
              user.pgUserId,
              fixture.budget.id,
              999,
            ),
          ).resolves.not.toThrow();
        },
      );
    });

    describe('Denied: pending, rejected, revoked, outsider', () => {
      it.each(PERMISSION_MATRIX.readDenied)(
        '%s cannot update budget sort order',
        async (role: PermissionLevel) => {
          const user = getUser(role);

          // Should throw or silently fail (user doesn't have access)
          await expect(
            budgetRepo.updateUserBudgetSort(
              user.pgUserId,
              fixture.budget.id,
              999,
            ),
          ).rejects.toThrow();
        },
      );
    });
  });

  // ==========================================================================
  // BGT-W03: delete (owner-only)
  // ==========================================================================

  describe('BGT-W03: delete', () => {
    it('owner can delete budget (tested via permission check)', async () => {
      // We don't actually delete the fixture budget, just verify owner has permission
      const canDelete = await budgetRepo.canAccess(
        fixture.owner.pgUserId,
        fixture.budget.id,
        'owner',
      );
      expect(canDelete).toBe(true);
    });

    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot delete budget',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        // Create repo with firebaseUid
        const repoWithUid = new BudgetRepository({
          firebaseUid: user.firebaseUid,
        });

        // Attempt to delete should throw
        await expect(
          repoWithUid.delete(user.pgUserId, fixture.budget.id),
        ).rejects.toThrow();
      },
    );
  });

  // ==========================================================================
  // BGT-S01: shareBudget (owner-only)
  // ==========================================================================

  describe('BGT-S01: shareBudget', () => {
    it('owner can share budget', async () => {
      // Owner has permission to share
      const canShare = await budgetRepo.canAccess(
        fixture.owner.pgUserId,
        fixture.budget.id,
        'owner',
      );
      expect(canShare).toBe(true);
    });

    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot share budget',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        // Create a unique email for each test
        const testEmail = `test-share-${role}-${Date.now()}@example.com`;

        // Attempt to share should throw (only owners can share)
        await expect(
          budgetRepo.shareBudget(
            fixture.budget.id,
            user.pgUserId,
            testEmail,
            'view',
          ),
        ).rejects.toThrow();
      },
    );
  });

  // ==========================================================================
  // BGT-S02: updateSharePermission (owner-only)
  // ==========================================================================

  describe('BGT-S02: updateSharePermission', () => {
    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot update share permissions',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        // Attempt to update editor's permission (should fail)
        await expect(
          budgetRepo.updateSharePermission(
            fixture.budget.id,
            fixture.editor.pgUserId,
            'view',
            user.pgUserId, // requestingUserId
          ),
        ).rejects.toThrow(/owner/i);
      },
    );
  });

  // ==========================================================================
  // BGT-S03: revokeShare (owner-only)
  // ==========================================================================

  describe('BGT-S03: revokeShare', () => {
    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot revoke shares',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        // Attempt to revoke viewer's access (should fail)
        await expect(
          budgetRepo.revokeShare(
            fixture.budget.id,
            fixture.viewer.pgUserId,
            user.pgUserId,
          ),
        ).rejects.toThrow(/owner/i);
      },
    );
  });

  // ==========================================================================
  // BGT-I01: getPendingInvites
  // ==========================================================================

  describe('BGT-I01: getPendingInvites', () => {
    it('pending user sees their pending invite', async () => {
      const invites = await budgetRepo.getPendingInvites(
        fixture.pending.pgUserId,
      );

      // Should have at least the pending invite for the test budget
      const testInvite = invites.find((i) => i.budgetId === fixture.budget.id);
      expect(testInvite).toBeDefined();
    });

    it('accepted users see no pending invites for this budget', async () => {
      const ownerInvites = await budgetRepo.getPendingInvites(
        fixture.owner.pgUserId,
      );
      const editorInvites = await budgetRepo.getPendingInvites(
        fixture.editor.pgUserId,
      );
      const viewerInvites = await budgetRepo.getPendingInvites(
        fixture.viewer.pgUserId,
      );

      // Already accepted users should not see pending invites for this budget
      expect(
        ownerInvites.find((i) => i.budgetId === fixture.budget.id),
      ).toBeUndefined();
      expect(
        editorInvites.find((i) => i.budgetId === fixture.budget.id),
      ).toBeUndefined();
      expect(
        viewerInvites.find((i) => i.budgetId === fixture.budget.id),
      ).toBeUndefined();
    });
  });

  // ==========================================================================
  // BGT-I02: getInviteById
  // ==========================================================================

  describe('BGT-I02: getInviteById', () => {
    it('pending user can get their invite details', async () => {
      // First get the invite ID
      const invites = await budgetRepo.getPendingInvites(
        fixture.pending.pgUserId,
      );
      const testInvite = invites.find((i) => i.budgetId === fixture.budget.id);

      if (testInvite) {
        const invite = await budgetRepo.getInviteById(
          testInvite.inviteId,
          fixture.pending.pgUserId,
        );
        expect(invite).not.toBeNull();
        expect(invite?.budgetId).toBe(fixture.budget.id);
      }
    });

    it('other users cannot access pending invite', async () => {
      // Get pending user's invite
      const invites = await budgetRepo.getPendingInvites(
        fixture.pending.pgUserId,
      );
      const testInvite = invites.find((i) => i.budgetId === fixture.budget.id);

      if (testInvite) {
        // Outsider should not be able to access it
        const invite = await budgetRepo.getInviteById(
          testInvite.inviteId,
          fixture.outsider.pgUserId,
        );
        expect(invite).toBeNull();
      }
    });
  });

  // ==========================================================================
  // BGT-P01: getPublicBudgetDetails
  // ==========================================================================

  describe('BGT-P01: getPublicBudgetDetails', () => {
    it('returns null for non-public budget', async () => {
      // Test budget is not public by default
      const details = await budgetRepo.getPublicBudgetDetails(
        fixture.budget.id,
      );
      expect(details).toBeNull();
    });
  });

  // ==========================================================================
  // BGT-P02: makeBudgetPublic (owner-only)
  // ==========================================================================

  describe('BGT-P02: makeBudgetPublic', () => {
    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot make budget public',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        await expect(
          budgetRepo.makeBudgetPublic(user.pgUserId, fixture.budget.id),
        ).rejects.toThrow();
      },
    );
  });

  // ==========================================================================
  // BGT-P03: makeBudgetPrivate (owner-only)
  // ==========================================================================

  describe('BGT-P03: makeBudgetPrivate', () => {
    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot make budget private',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        await expect(
          budgetRepo.makeBudgetPrivate(user.pgUserId, fixture.budget.id),
        ).rejects.toThrow();
      },
    );
  });

  // ==========================================================================
  // BGT-P04: makeBudgetShared (owner-only)
  // ==========================================================================

  describe('BGT-P04: makeBudgetShared', () => {
    it.each(PERMISSION_MATRIX.ownerDenied)(
      '%s cannot make budget shared',
      async (role: PermissionLevel) => {
        const user = getUser(role);

        await expect(
          budgetRepo.makeBudgetShared(user.pgUserId, fixture.budget.id),
        ).rejects.toThrow();
      },
    );
  });

  // ==========================================================================
  // BGT-P05: addPublicBudget / BGT-P06: removePublicBudget
  // These require a public budget to test, so we just verify the methods exist
  // ==========================================================================

  describe('BGT-P05/P06: Public budget subscription', () => {
    it('hasAddedPublicBudget returns false for non-subscribed user', async () => {
      const hasAdded = await budgetRepo.hasAddedPublicBudget(
        fixture.outsider.pgUserId,
        fixture.budget.id,
      );
      expect(hasAdded).toBe(false);
    });
  });

  // ==========================================================================
  // Cross-Budget Isolation
  // ==========================================================================

  describe('Cross-Budget Isolation', () => {
    it('outsider cannot access budget through any method', async () => {
      const results = await Promise.all([
        budgetRepo.findById(fixture.budget.id, fixture.outsider.pgUserId),
        budgetRepo.userHasAccess(fixture.outsider.pgUserId, fixture.budget.id),
        budgetRepo.canAccess(
          fixture.outsider.pgUserId,
          fixture.budget.id,
          'view',
        ),
        budgetRepo.getAcceptedShare(
          fixture.budget.id,
          fixture.outsider.pgUserId,
        ),
      ]);

      expect(results[0]).toBeNull(); // findById
      expect(results[1]).toBe(false); // userHasAccess
      expect(results[2]).toBe(false); // canAccess
      expect(results[3]).toBeNull(); // getAcceptedShare
    });
  });

  // ==========================================================================
  // Premium and Owner-specific methods
  // ==========================================================================

  describe('Owner-specific read methods', () => {
    describe('getOwnerCount', () => {
      it('returns correct owner count', async () => {
        const count = await budgetRepo.getOwnerCount(fixture.budget.id);
        expect(count).toBeGreaterThanOrEqual(1);
      });
    });

    describe('isAcceptedOwner', () => {
      it('owner is accepted owner', async () => {
        const isOwner = await budgetRepo.isAcceptedOwner(
          fixture.budget.id,
          fixture.owner.pgUserId,
        );
        expect(isOwner).toBe(true);
      });

      it('editor is not accepted owner', async () => {
        const isOwner = await budgetRepo.isAcceptedOwner(
          fixture.budget.id,
          fixture.editor.pgUserId,
        );
        expect(isOwner).toBe(false);
      });
    });

    describe('getOtherOwners', () => {
      it('returns empty for single-owner budget', async () => {
        const others = await budgetRepo.getOtherOwners(
          fixture.budget.id,
          fixture.owner.pgUserId,
        );
        expect(others).toHaveLength(0);
      });
    });

    describe('hasPremiumOwner', () => {
      it('returns boolean for premium status check', async () => {
        const hasPremium = await budgetRepo.hasPremiumOwner(fixture.budget.id);
        expect(typeof hasPremium).toBe('boolean');
      });
    });
  });
});
