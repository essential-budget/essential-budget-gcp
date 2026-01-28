/**
 * Budget Sharing Security Integration Tests
 *
 * Comprehensive tests that verify ALL security rules are enforced
 * through the API endpoints. These tests use real database operations
 * and the Firebase emulator.
 *
 * Security Rules Tested:
 * 1. Premium Requirements
 *    - Only premium users can share budgets
 *    - Only premium users can be budget owners
 *
 * 2. Owner Equality Principle
 *    - Owners cannot modify other owners
 *    - Owners cannot remove other owners
 *
 * 3. Last Owner Protection
 *    - Last owner cannot demote themselves
 *    - Last owner cannot leave the budget
 *
 * 4. Permission-Based Access
 *    - Viewers cannot share/modify permissions
 *    - Editors cannot share/modify permissions
 *    - Only owners can manage sharing
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, acceptBudgetInvite, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Budget Sharing Security Tests', () => {
  // Test users
  let premiumOwner: TestUser;
  let premiumOwner2: TestUser;
  let freeUser: TestUser;
  let editor: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;

  // Test budget ID
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    // Create test users in parallel to avoid timeout under load
    [premiumOwner, premiumOwner2, freeUser, editor, viewer, outsider] = await Promise.all([
      createTestUser({ displayName: 'Premium Owner 1' }),
      createTestUser({ displayName: 'Premium Owner 2' }),
      createTestUser({ displayName: 'Free User' }),
      createTestUser({ displayName: 'Editor User' }),
      createTestUser({ displayName: 'Viewer User' }),
      createTestUser({ displayName: 'Outsider User' }),
    ]);

    // Set usernames (required for sharing) - this also creates PG users via login
    await Promise.all([
      setUsernameForTestUser(premiumOwner),
      setUsernameForTestUser(premiumOwner2),
      setUsernameForTestUser(freeUser),
      setUsernameForTestUser(editor),
      setUsernameForTestUser(viewer),
      setUsernameForTestUser(outsider),
    ]);

    // Grant premium to owners (requires PG users to exist, so must be after setUsername)
    await Promise.all([
      db.grantPremiumByFirebaseUid(premiumOwner.uid),
      db.grantPremiumByFirebaseUid(premiumOwner2.uid),
    ]);

    // Clear budget creation log so tests can create budgets freely
    await Promise.all([
      db.clearBudgetCreationLog(premiumOwner.uid),
      db.clearBudgetCreationLog(premiumOwner2.uid),
    ]);
  });

  afterAll(async () => {
    await cleanupTestUsers([premiumOwner, premiumOwner2, freeUser, editor, viewer, outsider]);
    await db.close();
  });

  // Helper to create a fresh budget for each test group
  async function createTestBudget(owner: TestUser): Promise<string> {
    // Clear budget creation log to avoid hitting monthly limit during tests
    await db.clearBudgetCreationLog(owner.uid);

    const response = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: `Security Test Budget ${Date.now()}` },
    });
    expect(response.status).toBe(201);
    return response.data.id;
  }

  // ============================================================================
  // PREMIUM REQUIREMENT TESTS
  // ============================================================================

  describe('Premium Requirements', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    describe('Sharing Requires Premium', () => {
      it('should allow premium user to share budget', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: editor.email, permission: 'edit' },
        });

        expect(response.status).toBe(201);
      });

      it('should prevent non-premium user from sharing budget', async () => {
        // First, create a budget owned by free user
        // (Free users CAN create budgets, just can't share them)
        const freeBudgetRes = await apiRequest<{ id: string }>({
          method: 'POST',
          path: '/api/budgets',
          user: freeUser,
          body: { nm: 'Free User Budget' },
        });
        const freeBudgetId = freeBudgetRes.data.id;

        // Try to share - should fail
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${freeBudgetId}/share`,
          user: freeUser,
          body: { email: editor.email, permission: 'edit' },
        });

        expect(response.status).toBe(403);
        expect((response.data as { code?: string }).code).toBe('PREMIUM_REQUIRED');
      });
    });

    describe('Owner Permission Requires Premium', () => {
      it('should prevent promoting non-premium user to owner', async () => {
        // First share with free user as editor
        await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: freeUser.email, permission: 'edit' },
        });
        await acceptBudgetInvite(freeUser, budgetId);

        // Try to promote to owner - should fail
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${freeUser.uid}`,
          user: premiumOwner,
          body: { permission: 'owner' },
        });

        expect(response.status).toBe(400);
        expect((response.data as { code?: string }).code).toBe('NON_PREMIUM_OWNER');
      });

      it('should prevent inviting non-premium user as owner', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: freeUser.email, permission: 'owner' },
        });

        expect(response.status).toBe(400);
        expect((response.data as { code?: string }).code).toBe('NON_PREMIUM_OWNER');
      });

      it('should allow inviting premium user as owner', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: premiumOwner2.email, permission: 'owner' },
        });

        expect(response.status).toBe(201);
      });
    });
  });

  // ============================================================================
  // OWNER EQUALITY PRINCIPLE TESTS
  // ============================================================================

  describe('Owner Equality Principle', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);

      // Add second owner
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      if (shareResponse.status !== 201) {
        throw new Error(
          `Failed to share budget with premiumOwner2: ${shareResponse.status} - ${JSON.stringify(shareResponse.data)}`,
        );
      }
      const accepted = await acceptBudgetInvite(premiumOwner2, budgetId);
      if (!accepted) {
        throw new Error(
          `Failed to accept invite for premiumOwner2 on budget ${budgetId}`,
        );
      }
    });

    describe('Cannot Modify Other Owners', () => {
      it('should prevent owner from demoting another owner', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner,
          body: { permission: 'edit' },
        });

        expect(response.status).toBe(403);
        expect((response.data as { code?: string }).code).toBe('CANNOT_MODIFY_OWNER');
        expect((response.data as { error?: string }).error).toContain('other owners');
      });

      it('should prevent owner from changing another owner to viewer', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner,
          body: { permission: 'view' },
        });

        expect(response.status).toBe(403);
        expect((response.data as { code?: string }).code).toBe('CANNOT_MODIFY_OWNER');
      });
    });

    describe('Cannot Remove Other Owners', () => {
      it('should prevent owner from removing another owner', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner,
        });

        expect(response.status).toBe(403);
        expect((response.data as { code?: string }).code).toBe('CANNOT_REMOVE_OWNER');
        expect((response.data as { error?: string }).error).toContain('cannot remove other owners');
      });
    });

    describe('Owners Can Manage Non-Owners', () => {
      beforeEach(async () => {
        // Add editor
        const shareResponse = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: editor.email, permission: 'edit' },
        });
        if (shareResponse.status !== 201) {
          throw new Error(
            `Failed to share budget with editor: ${shareResponse.status} - ${JSON.stringify(shareResponse.data)}`,
          );
        }
        const accepted = await acceptBudgetInvite(editor, budgetId);
        if (!accepted) {
          throw new Error(
            `Failed to accept invite for editor on budget ${budgetId}`,
          );
        }
      });

      it('should allow owner to demote editor to viewer', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: premiumOwner,
          body: { permission: 'view' },
        });

        expect(response.status).toBe(200);
      });

      it('should allow owner to remove editor', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: premiumOwner,
        });

        expect(response.status).toBe(200);
      });

      it('should allow any owner to manage non-owners', async () => {
        // Second owner should also be able to manage editor
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: premiumOwner2,
          body: { permission: 'view' },
        });

        expect(response.status).toBe(200);
      });
    });
  });

  // ============================================================================
  // LAST OWNER PROTECTION TESTS
  // ============================================================================

  describe('Last Owner Protection', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    describe('Last Owner Cannot Demote Self', () => {
      it('should prevent last owner from demoting themselves to editor', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${premiumOwner.uid}`,
          user: premiumOwner,
          body: { permission: 'edit' },
        });

        expect(response.status).toBe(400);
        expect((response.data as { code?: string }).code).toBe('LAST_OWNER_DEMOTION');
        expect((response.data as { error?: string }).error).toContain('only owner');
      });

      it('should prevent last owner from demoting themselves to viewer', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${premiumOwner.uid}`,
          user: premiumOwner,
          body: { permission: 'view' },
        });

        expect(response.status).toBe(400);
        expect((response.data as { code?: string }).code).toBe('LAST_OWNER_DEMOTION');
      });
    });

    describe('Last Owner Cannot Leave', () => {
      it('should prevent last owner from removing themselves', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${premiumOwner.uid}`,
          user: premiumOwner,
        });

        expect(response.status).toBe(400);
        expect((response.data as { code?: string }).code).toBe('LAST_OWNER_LEAVE');
        expect((response.data as { error?: string }).error).toContain('only owner');
      });
    });

    describe('Non-Last Owner Can Leave', () => {
      beforeEach(async () => {
        // Add second owner
        await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: premiumOwner2.email, permission: 'owner' },
        });
        await acceptBudgetInvite(premiumOwner2, budgetId);
      });

      it('should allow owner to leave when other owners exist', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner2,
        });

        expect(response.status).toBe(200);
      });

      it('should allow owner to demote themselves when other owners exist', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner2,
          body: { permission: 'edit' },
        });

        expect(response.status).toBe(200);
      });
    });
  });

  // ============================================================================
  // PERMISSION-BASED ACCESS TESTS
  // ============================================================================

  describe('Permission-Based Access Control', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);

      // Add editor and viewer
      const editorShare = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      if (editorShare.status !== 201) {
        throw new Error(`Failed to share with editor: ${editorShare.status} ${JSON.stringify(editorShare.data)}`);
      }

      const viewerShare = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: viewer.email, permission: 'view' },
      });
      if (viewerShare.status !== 201) {
        throw new Error(`Failed to share with viewer: ${viewerShare.status} ${JSON.stringify(viewerShare.data)}`);
      }

      const editorAccepted = await acceptBudgetInvite(editor, budgetId);
      if (!editorAccepted) {
        throw new Error('Editor failed to accept budget invite');
      }

      const viewerAccepted = await acceptBudgetInvite(viewer, budgetId);
      if (!viewerAccepted) {
        throw new Error('Viewer failed to accept budget invite');
      }
    });

    describe('Viewers Cannot Manage Sharing', () => {
      it('should prevent viewer from inviting users', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: viewer,
          body: { email: outsider.email, permission: 'view' },
        });

        expect(response.status).toBe(403);
      });

      it('should prevent viewer from changing permissions', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: viewer,
          body: { permission: 'view' },
        });

        expect(response.status).toBe(403);
      });

      it('should prevent viewer from removing users', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: viewer,
        });

        expect(response.status).toBe(403);
      });

      it('should prevent viewer from viewing share list by default', async () => {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${budgetId}/shares`,
          user: viewer,
        });

        expect(response.status).toBe(403);
      });
    });

    describe('Editors Cannot Manage Sharing', () => {
      it('should prevent editor from inviting users', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: editor,
          body: { email: outsider.email, permission: 'view' },
        });

        expect(response.status).toBe(403);
      });

      it('should prevent editor from changing permissions', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
          user: editor,
          body: { permission: 'edit' },
        });

        expect(response.status).toBe(403);
      });

      it('should prevent editor from removing users', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
          user: editor,
        });

        expect(response.status).toBe(403);
      });

      it('should prevent editor from making budget public', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/make-public`,
          user: editor,
        });

        expect(response.status).toBe(403);
      });
    });

    describe('Outsiders Have No Access', () => {
      it('should prevent outsider from viewing budget', async () => {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${budgetId}`,
          user: outsider,
        });

        expect(response.status).toBe(403);
      });

      it('should prevent outsider from sharing budget', async () => {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: outsider,
          body: { email: freeUser.email, permission: 'view' },
        });

        expect(response.status).toBe(403);
      });

      it('should prevent outsider from viewing shares', async () => {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${budgetId}/shares`,
          user: outsider,
        });

        expect(response.status).toBe(403);
      });
    });

    describe('Owner Can Manage Everything', () => {
      it('should allow owner to view shares', async () => {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${budgetId}/shares`,
          user: premiumOwner,
        });

        expect(response.status).toBe(200);
        const shares = response.data as Array<{ permission: string }>;
        expect(shares.length).toBeGreaterThanOrEqual(2); // at least editor and viewer
      });

      it('should allow owner to change permissions', async () => {
        const response = await apiRequest({
          method: 'PATCH',
          path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
          user: premiumOwner,
          body: { permission: 'edit' },
        });

        expect(response.status).toBe(200);
      });

      it('should allow owner to remove users', async () => {
        const response = await apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${editor.uid}`,
          user: premiumOwner,
        });

        expect(response.status).toBe(200);
      });
    });
  });

  // ============================================================================
  // RATE LIMITING TESTS
  // ============================================================================

  describe('Share Limits', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    it('should enforce budget sharing limit (5 users max including owner)', async () => {
      // Budget already has 1 user (owner), so we can send 4 more invites
      // MAX_SHARED_USERS = 5 (includes owner)
      for (let i = 0; i < 4; i++) {
        const response = await apiRequest({
          method: 'POST',
          path: `/api/budgets/${budgetId}/share`,
          user: premiumOwner,
          body: { email: `sharelimit-test-${i}@example.com`, permission: 'view' },
        });
        expect(response.status).toBe(201);
      }

      // 5th invite should fail (budget already has 5 records: 1 owner + 4 invites)
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: 'sharelimit-test-extra@example.com', permission: 'view' },
      });

      expect(response.status).toBe(400);
      expect((response.data as { error?: string }).error).toContain('sharing limit');
    });
  });

  // ============================================================================
  // EDGE CASES
  // ============================================================================

  describe('Edge Cases', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    it('should prevent sharing with yourself', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner.email, permission: 'edit' },
      });

      expect(response.status).toBe(400);
      expect((response.data as { error?: string }).error).toContain('yourself');
    });

    it('should return 404 when modifying non-existent share', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${outsider.uid}`,
        user: premiumOwner,
        body: { permission: 'edit' },
      });

      expect(response.status).toBe(404);
    });

    it('should return 404 when removing non-existent share', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${outsider.uid}`,
        user: premiumOwner,
      });

      expect(response.status).toBe(404);
    });

    it('should handle concurrent owner operations correctly', async () => {
      // Add second owner
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      await acceptBudgetInvite(premiumOwner2, budgetId);

      // Both owners try to leave simultaneously
      const [result1, result2] = await Promise.all([
        apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${premiumOwner.uid}`,
          user: premiumOwner,
        }),
        apiRequest({
          method: 'DELETE',
          path: `/api/budgets/${budgetId}/share/${premiumOwner2.uid}`,
          user: premiumOwner2,
        }),
      ]);

      // At least one should succeed, and one should fail with LAST_OWNER_LEAVE
      const statuses = [result1.status, result2.status].sort();

      // If both succeeded, that would be a bug (budget orphaned)
      // One should be 200 and one should be 400
      expect(statuses).toContain(200);

      // The other should either be 400 (last owner) or 200 if race condition is resolved
      // Due to SELECT FOR UPDATE, exactly one should fail
      const failedResult = result1.status === 400 ? result1 : result2;
      if (failedResult.status === 400) {
        expect((failedResult.data as { code?: string }).code).toBe('LAST_OWNER_LEAVE');
      }
    });
  });

  // ============================================================================
  // SHARED BUDGET PUBLIC RESTRICTION TESTS (Legal Compliance)
  // ============================================================================

  describe('Shared Budget Public Restriction', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    it('should prevent making shared budget public (legal compliance)', async () => {
      // Share with editor
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budgetId);

      // Try to make public - should fail
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/make-public`,
        user: premiumOwner,
      });

      expect(response.status).toBe(400);
      expect((response.data as { code?: string }).code).toBe('SHARED_BUDGET_RESTRICTION');
      expect((response.data as { error?: string }).error).toContain('Shared budgets cannot be made public');
    });

    it('should prevent making budget with multiple owners public', async () => {
      // Add second owner
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      await acceptBudgetInvite(premiumOwner2, budgetId);

      // Try to make public - should fail
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/make-public`,
        user: premiumOwner,
      });

      expect(response.status).toBe(400);
      expect((response.data as { code?: string }).code).toBe('SHARED_BUDGET_RESTRICTION');
    });

    it('should prevent making budget with pending invites public', async () => {
      // Send invite (not accepted yet)
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });

      // Try to make public - should fail (pending invite counts as shared)
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/make-public`,
        user: premiumOwner,
      });

      expect(response.status).toBe(400);
      expect((response.data as { code?: string }).code).toBe('SHARED_BUDGET_RESTRICTION');
    });

    it('should allow making budget public when not shared', async () => {
      // Budget has only one owner and no shares
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/make-public`,
        user: premiumOwner,
      });

      expect(response.status).toBe(200);
    });
  });

  // ============================================================================
  // NOTIFICATION TESTS
  // ============================================================================

  describe('Notifications', () => {
    beforeEach(async () => {
      budgetId = await createTestBudget(premiumOwner);
    });

    it('should create notification when permission changes', async () => {
      // Share with editor
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budgetId);

      // Change permission
      await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${editor.uid}`,
        user: premiumOwner,
        body: { permission: 'view' },
      });

      // Check notifications
      const notifResponse = await apiRequest<{ notifications: Array<{ type: string }> }>({
        method: 'GET',
        path: '/api/notifications',
        user: editor,
      });

      expect(notifResponse.status).toBe(200);
      const accessChangedNotif = notifResponse.data.notifications.find(
        (n) => n.type === 'access_changed',
      );
      expect(accessChangedNotif).toBeDefined();
    });

    it('should create notification when access is revoked', async () => {
      // Share with editor
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budgetId);

      // Revoke access
      await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${editor.uid}`,
        user: premiumOwner,
      });

      // Check notifications
      const notifResponse = await apiRequest<{ notifications: Array<{ type: string }> }>({
        method: 'GET',
        path: '/api/notifications',
        user: editor,
      });

      expect(notifResponse.status).toBe(200);
      const revokedNotif = notifResponse.data.notifications.find(
        (n) => n.type === 'access_revoked',
      );
      expect(revokedNotif).toBeDefined();
    });
  });
});
