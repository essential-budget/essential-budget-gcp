/**
 * Unit Tests for Budget Sharing Security Rules
 *
 * These tests verify the PURE security rule functions that have no external
 * dependencies. They ensure that the core security logic cannot accidentally
 * change without breaking tests.
 *
 * Security Rules Tested:
 * 1. Premium requirement for owner permission
 * 2. Owner equality principle (cannot modify/remove other owners)
 * 3. Self-demotion detection
 * 4. Self-removal as owner detection
 * 5. Last owner protection
 */

import { describe, it, expect } from 'bun:test';
import {
  requiresPremiumCheck,
  isAttemptingToModifyAnotherOwner,
  isSelfDemotion,
  isSelfRemovalAsOwner,
  isLastOwner,
  isAttemptingToRemoveAnotherOwner,
  type BudgetPermission,
} from '../sharing-rules';

describe('Sharing Security Rules (Pure Functions)', () => {
  // ============================================================================
  // PREMIUM REQUIREMENT RULE
  // ============================================================================

  describe('requiresPremiumCheck', () => {
    it('should return true for owner permission', () => {
      expect(requiresPremiumCheck('owner')).toBe(true);
    });

    it('should return false for edit permission', () => {
      expect(requiresPremiumCheck('edit')).toBe(false);
    });

    it('should return false for view permission', () => {
      expect(requiresPremiumCheck('view')).toBe(false);
    });

    // Exhaustive test: all permissions
    it('should only require premium for owner permission (exhaustive)', () => {
      const permissions: BudgetPermission[] = ['view', 'edit', 'owner'];
      const results = permissions.map((p) => ({
        permission: p,
        requiresPremium: requiresPremiumCheck(p),
      }));

      expect(results).toEqual([
        { permission: 'view', requiresPremium: false },
        { permission: 'edit', requiresPremium: false },
        { permission: 'owner', requiresPremium: true },
      ]);
    });
  });

  // ============================================================================
  // OWNER EQUALITY PRINCIPLE - MODIFICATION
  // ============================================================================

  describe('isAttemptingToModifyAnotherOwner', () => {
    const actorId = 'actor-123';
    const targetId = 'target-456';

    describe('when target is owner', () => {
      it('should return true when actor modifies a different owner', () => {
        expect(
          isAttemptingToModifyAnotherOwner(actorId, targetId, 'owner'),
        ).toBe(true);
      });

      it('should return false when actor modifies themselves', () => {
        expect(
          isAttemptingToModifyAnotherOwner(actorId, actorId, 'owner'),
        ).toBe(false);
      });
    });

    describe('when target is not owner', () => {
      it('should return false when target is editor', () => {
        expect(
          isAttemptingToModifyAnotherOwner(actorId, targetId, 'edit'),
        ).toBe(false);
      });

      it('should return false when target is viewer', () => {
        expect(
          isAttemptingToModifyAnotherOwner(actorId, targetId, 'view'),
        ).toBe(false);
      });

      it('should return false for self-modification as editor', () => {
        expect(isAttemptingToModifyAnotherOwner(actorId, actorId, 'edit')).toBe(
          false,
        );
      });
    });

    // Edge case: same user ID format variations
    it('should correctly compare user IDs (case sensitive)', () => {
      expect(
        isAttemptingToModifyAnotherOwner('User-123', 'user-123', 'owner'),
      ).toBe(true);
      expect(
        isAttemptingToModifyAnotherOwner('user-123', 'user-123', 'owner'),
      ).toBe(false);
    });
  });

  // ============================================================================
  // OWNER EQUALITY PRINCIPLE - REMOVAL
  // ============================================================================

  describe('isAttemptingToRemoveAnotherOwner', () => {
    const actorId = 'actor-123';
    const targetId = 'target-456';

    describe('when target is owner', () => {
      it('should return true when actor removes a different owner', () => {
        expect(
          isAttemptingToRemoveAnotherOwner(actorId, targetId, 'owner'),
        ).toBe(true);
      });

      it('should return false when actor removes themselves (self-leave)', () => {
        expect(
          isAttemptingToRemoveAnotherOwner(actorId, actorId, 'owner'),
        ).toBe(false);
      });
    });

    describe('when target is not owner', () => {
      it('should return false when target is editor', () => {
        expect(
          isAttemptingToRemoveAnotherOwner(actorId, targetId, 'edit'),
        ).toBe(false);
      });

      it('should return false when target is viewer', () => {
        expect(
          isAttemptingToRemoveAnotherOwner(actorId, targetId, 'view'),
        ).toBe(false);
      });
    });
  });

  // ============================================================================
  // SELF-DEMOTION DETECTION
  // ============================================================================

  describe('isSelfDemotion', () => {
    const userId = 'user-123';
    const otherUserId = 'other-456';

    describe('when user demotes themselves from owner', () => {
      it('should return true when owner demotes self to edit', () => {
        expect(isSelfDemotion(userId, userId, 'owner', 'edit')).toBe(true);
      });

      it('should return true when owner demotes self to view', () => {
        expect(isSelfDemotion(userId, userId, 'owner', 'view')).toBe(true);
      });
    });

    describe('when user keeps owner permission', () => {
      it('should return false when owner stays owner', () => {
        expect(isSelfDemotion(userId, userId, 'owner', 'owner')).toBe(false);
      });
    });

    describe('when modifying another user', () => {
      it('should return false when demoting another user', () => {
        expect(isSelfDemotion(userId, otherUserId, 'owner', 'edit')).toBe(
          false,
        );
      });
    });

    describe('when user is not owner', () => {
      it('should return false when editor changes to view (not a demotion)', () => {
        expect(isSelfDemotion(userId, userId, 'edit', 'view')).toBe(false);
      });

      it('should return false when viewer changes to edit (promotion)', () => {
        expect(isSelfDemotion(userId, userId, 'view', 'edit')).toBe(false);
      });
    });

    // Exhaustive test matrix for self-modification
    it('should only detect owner->non-owner self-changes as demotion', () => {
      const permissions: BudgetPermission[] = ['view', 'edit', 'owner'];
      const results: Array<{
        from: BudgetPermission;
        to: BudgetPermission;
        isDemotion: boolean;
      }> = [];

      for (const from of permissions) {
        for (const to of permissions) {
          results.push({
            from,
            to,
            isDemotion: isSelfDemotion(userId, userId, from, to),
          });
        }
      }

      // Only owner -> view and owner -> edit should be demotions
      const demotions = results.filter((r) => r.isDemotion);
      expect(demotions).toEqual([
        { from: 'owner', to: 'view', isDemotion: true },
        { from: 'owner', to: 'edit', isDemotion: true },
      ]);
    });
  });

  // ============================================================================
  // SELF-REMOVAL AS OWNER DETECTION
  // ============================================================================

  describe('isSelfRemovalAsOwner', () => {
    const userId = 'user-123';
    const otherUserId = 'other-456';

    it('should return true when owner removes themselves', () => {
      expect(isSelfRemovalAsOwner(userId, userId, 'owner')).toBe(true);
    });

    it('should return false when owner removes another owner', () => {
      expect(isSelfRemovalAsOwner(userId, otherUserId, 'owner')).toBe(false);
    });

    it('should return false when editor removes themselves', () => {
      expect(isSelfRemovalAsOwner(userId, userId, 'edit')).toBe(false);
    });

    it('should return false when viewer removes themselves', () => {
      expect(isSelfRemovalAsOwner(userId, userId, 'view')).toBe(false);
    });

    it('should return false when removing a non-owner', () => {
      expect(isSelfRemovalAsOwner(userId, otherUserId, 'edit')).toBe(false);
      expect(isSelfRemovalAsOwner(userId, otherUserId, 'view')).toBe(false);
    });
  });

  // ============================================================================
  // LAST OWNER PROTECTION
  // ============================================================================

  describe('isLastOwner', () => {
    it('should return true when owner count is 1', () => {
      expect(isLastOwner(1)).toBe(true);
    });

    it('should return true when owner count is 0 (edge case)', () => {
      expect(isLastOwner(0)).toBe(true);
    });

    it('should return true when owner count is negative (edge case)', () => {
      expect(isLastOwner(-1)).toBe(true);
    });

    it('should return false when owner count is 2', () => {
      expect(isLastOwner(2)).toBe(false);
    });

    it('should return false when owner count is greater than 2', () => {
      expect(isLastOwner(3)).toBe(false);
      expect(isLastOwner(10)).toBe(false);
      expect(isLastOwner(100)).toBe(false);
    });

    // Boundary test
    it('should correctly handle the boundary at 1 (exhaustive)', () => {
      expect(isLastOwner(0)).toBe(true);
      expect(isLastOwner(1)).toBe(true);
      expect(isLastOwner(2)).toBe(false);
    });
  });

  // ============================================================================
  // SECURITY RULE COMBINATIONS
  // ============================================================================

  describe('Security Rule Combinations', () => {
    const actorId = 'actor-123';
    const targetId = 'target-456';

    describe('Owner modifying another owner scenarios', () => {
      it('should detect forbidden owner-to-owner modifications regardless of new permission', () => {
        // Actor is owner, target is owner, they are different people
        // The "cannot modify another owner" rule applies regardless of what permission
        // you're trying to change them to - the rule blocks ALL modifications
        const cannotModify = isAttemptingToModifyAnotherOwner(
          actorId,
          targetId,
          'owner',
        );
        expect(cannotModify).toBe(true);

        // Verify the rule is purely about the target's CURRENT permission being 'owner'
        // and the actor being a different person - not about what they're changing to
        expect(
          isAttemptingToModifyAnotherOwner(actorId, targetId, 'edit'),
        ).toBe(false); // target is editor
        expect(
          isAttemptingToModifyAnotherOwner(actorId, targetId, 'view'),
        ).toBe(false); // target is viewer
      });
    });

    describe('Last owner self-modification scenarios', () => {
      it('should detect last owner trying to demote themselves', () => {
        // User is owner, modifying themselves, demoting to edit
        const isSelf = isSelfDemotion(actorId, actorId, 'owner', 'edit');
        const isLast = isLastOwner(1);

        expect(isSelf).toBe(true);
        expect(isLast).toBe(true);
        // Both conditions together = forbidden action
      });

      it('should allow non-last owner to demote themselves', () => {
        const isSelf = isSelfDemotion(actorId, actorId, 'owner', 'edit');
        const isLast = isLastOwner(2);

        expect(isSelf).toBe(true);
        expect(isLast).toBe(false);
        // Demotion allowed because not last owner
      });
    });

    describe('Last owner self-removal scenarios', () => {
      it('should detect last owner trying to leave', () => {
        const isSelfLeave = isSelfRemovalAsOwner(actorId, actorId, 'owner');
        const isLast = isLastOwner(1);

        expect(isSelfLeave).toBe(true);
        expect(isLast).toBe(true);
        // Both conditions together = forbidden action
      });

      it('should allow non-last owner to leave', () => {
        const isSelfLeave = isSelfRemovalAsOwner(actorId, actorId, 'owner');
        const isLast = isLastOwner(3);

        expect(isSelfLeave).toBe(true);
        expect(isLast).toBe(false);
        // Leaving allowed because not last owner
      });
    });
  });
});
