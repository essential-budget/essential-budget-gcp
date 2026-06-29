/**
 * Budget Disambiguation Tests
 *
 * Test IDs: DIS-01 to DIS-08
 *
 * Tests the `sharedBy` field that shows who shared/published a budget:
 * - For shared budgets (direct sharing): shows the email of the sharer
 * - For public budgets: shows the username of the publisher
 * - Not shown to budget owners (they don't need disambiguation)
 *
 * This feature helps users distinguish between multiple budgets with the same name
 * when they have access to budgets from different sources.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import {
  createRLSTestFixture,
  cleanupRLSTestFixture,
  type RLSTestFixture,
} from './utils/rls-test-fixture';
import {
  closeTestDatabaseConnection,
  getTestDatabaseConnection,
} from './utils/rls-test-helpers';
import { BudgetRepository } from '../src/repositories/budget.repository';

describe('Budget Disambiguation (DIS-01 to DIS-08)', () => {
  let fixture: RLSTestFixture;
  let budgetRepo: BudgetRepository;

  beforeAll(async () => {
    fixture = await createRLSTestFixture('BudgetDisambig');
    budgetRepo = new BudgetRepository({});
  });

  afterAll(async () => {
    if (fixture) {
      await cleanupRLSTestFixture(fixture);
    }
    await closeTestDatabaseConnection();
  });

  // ==========================================================================
  // SHARED BUDGET DISAMBIGUATION (DIS-01 to DIS-04)
  // ==========================================================================

  describe('Shared Budget Disambiguation', () => {
    describe('DIS-01: Owner does NOT see sharedBy field', () => {
      it('should not include sharedBy for budget owner in findByUserId', async () => {
        const budgets = await budgetRepo.findByUserId(fixture.owner.pgUserId);
        const testBudget = budgets.find((b) => b.id === fixture.budget.id);

        expect(testBudget).toBeDefined();
        expect(testBudget?.sharedBy).toBeUndefined();
      });

      it('should not include sharedBy for budget owner in findById', async () => {
        const budget = await budgetRepo.findById(
          fixture.budget.id,
          fixture.owner.pgUserId,
        );

        expect(budget).not.toBeNull();
        expect(budget?.sharedBy).toBeUndefined();
      });
    });

    describe('DIS-02: Editor sees sharedBy as owner email', () => {
      it('should include owner email as sharedBy for editor in findByUserId', async () => {
        const budgets = await budgetRepo.findByUserId(fixture.editor.pgUserId);
        const testBudget = budgets.find((b) => b.id === fixture.budget.id);

        expect(testBudget).toBeDefined();
        expect(testBudget?.sharedBy).toBe(fixture.owner.email);
      });

      it('should include owner email as sharedBy for editor in findById', async () => {
        const budget = await budgetRepo.findById(
          fixture.budget.id,
          fixture.editor.pgUserId,
        );

        expect(budget).not.toBeNull();
        expect(budget?.sharedBy).toBe(fixture.owner.email);
      });
    });

    describe('DIS-03: Viewer sees sharedBy as owner email', () => {
      it('should include owner email as sharedBy for viewer in findByUserId', async () => {
        const budgets = await budgetRepo.findByUserId(fixture.viewer.pgUserId);
        const testBudget = budgets.find((b) => b.id === fixture.budget.id);

        expect(testBudget).toBeDefined();
        expect(testBudget?.sharedBy).toBe(fixture.owner.email);
      });

      it('should include owner email as sharedBy for viewer in findById', async () => {
        const budget = await budgetRepo.findById(
          fixture.budget.id,
          fixture.viewer.pgUserId,
        );

        expect(budget).not.toBeNull();
        expect(budget?.sharedBy).toBe(fixture.owner.email);
      });
    });

    describe('DIS-04: sharedBy reflects actual sharer (not budget creator)', () => {
      it('should show the email of the user who shared, not necessarily the creator', async () => {
        // The editor and viewer both received shares from owner
        // So their sharedBy should be the owner's email
        const editorBudgets = await budgetRepo.findByUserId(
          fixture.editor.pgUserId,
        );
        const viewerBudgets = await budgetRepo.findByUserId(
          fixture.viewer.pgUserId,
        );

        const editorBudget = editorBudgets.find(
          (b) => b.id === fixture.budget.id,
        );
        const viewerBudget = viewerBudgets.find(
          (b) => b.id === fixture.budget.id,
        );

        // Both should show owner's email since owner shared with both
        expect(editorBudget?.sharedBy).toBe(fixture.owner.email);
        expect(viewerBudget?.sharedBy).toBe(fixture.owner.email);
      });
    });
  });

  // ==========================================================================
  // PUBLIC BUDGET DISAMBIGUATION (DIS-05 to DIS-08)
  // ==========================================================================

  describe('Public Budget Disambiguation', () => {
    // Helper to get owner's username from database
    async function getOwnerUsername(): Promise<string | null> {
      const sql = getTestDatabaseConnection();
      const [user] = await sql<Array<{ username: string | null }>>`
        SELECT username FROM users WHERE id = ${fixture.owner.pgUserId}::uuid
      `;
      return user?.username ?? null;
    }

    describe('DIS-05: Public budget owner does NOT see sharedBy field', () => {
      it('should not include sharedBy for public budget owner in findByUserId', async () => {
        const budgets = await budgetRepo.findByUserId(fixture.owner.pgUserId);
        const publicBudget = budgets.find(
          (b) => b.id === fixture.publicBudget.id,
        );

        expect(publicBudget).toBeDefined();
        expect(publicBudget?.sharedBy).toBeUndefined();
      });

      it('should not include sharedBy for public budget owner in findById', async () => {
        const budget = await budgetRepo.findById(
          fixture.publicBudget.id,
          fixture.owner.pgUserId,
        );

        expect(budget).not.toBeNull();
        expect(budget?.sharedBy).toBeUndefined();
      });
    });

    describe('DIS-06: Public viewer sees sharedBy as owner username', () => {
      it('should include owner username as sharedBy for public viewer in findByUserId', async () => {
        const ownerUsername = await getOwnerUsername();
        expect(ownerUsername).not.toBeNull();

        const budgets = await budgetRepo.findByUserId(
          fixture.publicViewer.pgUserId,
        );
        const publicBudget = budgets.find(
          (b) => b.id === fixture.publicBudget.id,
        );

        expect(publicBudget).toBeDefined();
        expect(publicBudget?.sharedBy).toBe(ownerUsername!);
      });

      it('should include owner username as sharedBy for public viewer in findById', async () => {
        const ownerUsername = await getOwnerUsername();
        expect(ownerUsername).not.toBeNull();

        const budget = await budgetRepo.findById(
          fixture.publicBudget.id,
          fixture.publicViewer.pgUserId,
        );

        expect(budget).not.toBeNull();
        expect(budget?.sharedBy).toBe(ownerUsername!);
      });
    });

    describe('DIS-07: Public budgets use username, not email', () => {
      it('should use username (public-facing) not email (private) for public budgets', async () => {
        const ownerUsername = await getOwnerUsername();
        expect(ownerUsername).not.toBeNull();

        const budgets = await budgetRepo.findByUserId(
          fixture.publicViewer.pgUserId,
        );
        const publicBudget = budgets.find(
          (b) => b.id === fixture.publicBudget.id,
        );

        // Should be username, NOT email
        expect(publicBudget?.sharedBy).toBe(ownerUsername!);
        expect(publicBudget?.sharedBy).not.toBe(fixture.owner.email);
      });
    });

    describe('DIS-08: Shared budgets use email, not username', () => {
      it('should use email (private sharing identifier) not username for shared budgets', async () => {
        const ownerUsername = await getOwnerUsername();

        const budgets = await budgetRepo.findByUserId(fixture.editor.pgUserId);
        const sharedBudget = budgets.find((b) => b.id === fixture.budget.id);

        // Should be email, NOT username (unless they happen to be the same)
        expect(sharedBudget?.sharedBy).toBe(fixture.owner.email);
        // Username might be different from email
        if (ownerUsername !== fixture.owner.email) {
          expect(sharedBudget?.sharedBy).not.toBe(ownerUsername);
        }
      });
    });
  });

  // ==========================================================================
  // EDGE CASES
  // ==========================================================================

  describe('Edge Cases', () => {
    describe('No sharedBy for users without access', () => {
      it('should not expose sharedBy when user has no access', async () => {
        // Outsider has no access to either budget
        const budgets = await budgetRepo.findByUserId(
          fixture.outsider.pgUserId,
        );

        // Should not see the shared budget
        const sharedBudget = budgets.find((b) => b.id === fixture.budget.id);
        expect(sharedBudget).toBeUndefined();

        // Should not see the public budget (not subscribed)
        const publicBudget = budgets.find(
          (b) => b.id === fixture.publicBudget.id,
        );
        expect(publicBudget).toBeUndefined();
      });
    });

    describe('findById without forUserId parameter', () => {
      it('should not include sharedBy when forUserId is not provided', async () => {
        // findById without forUserId doesn't compute user-specific fields
        const budget = await budgetRepo.findById(fixture.budget.id);

        expect(budget).not.toBeNull();
        // sharedBy is user-specific, so without forUserId it should be undefined
        expect(budget?.sharedBy).toBeUndefined();
      });
    });

    describe('Pending invites do not see sharedBy', () => {
      it('should not show budget to users with pending invites', async () => {
        // Pending user hasn't accepted the invite yet
        const budgets = await budgetRepo.findByUserId(fixture.pending.pgUserId);
        const pendingBudget = budgets.find((b) => b.id === fixture.budget.id);

        // Budget should not be visible to pending users
        expect(pendingBudget).toBeUndefined();
      });
    });

    describe('Revoked access does not see sharedBy', () => {
      it('should not show budget to users with revoked access', async () => {
        // Revoked user's access was removed
        const budgets = await budgetRepo.findByUserId(fixture.revoked.pgUserId);
        const revokedBudget = budgets.find((b) => b.id === fixture.budget.id);

        // Budget should not be visible to revoked users
        expect(revokedBudget).toBeUndefined();
      });
    });
  });
});
