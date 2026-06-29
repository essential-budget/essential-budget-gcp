/**
 * Premium Expiration Integration Tests
 *
 * Tests the consequences when a user's premium subscription expires:
 *
 * 1. Owner Demotion (when other premium owners exist)
 *    - Expired owner is demoted to editor
 *    - Other owners retain full access
 *    - Notifications sent to demoted user
 *
 * 2. Share Revocation (when no premium owners remain)
 *    - All non-owner shares (viewers, editors) are revoked
 *    - Expired owner remains as owner (now free tier)
 *    - Notifications sent to affected users
 *
 * 3. Edge Cases
 *    - User owns multiple budgets with different sharing configurations
 *    - Multiple owners, some premium, some not
 *    - Budget with no shares (should process without errors)
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Premium Expiration Tests', () => {
  // Test users
  let premiumOwner: TestUser;
  let premiumOwner2: TestUser;
  let editor: TestUser;
  let viewer: TestUser;

  // Budget ID
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    // Create test users
    premiumOwner = await createTestUser({ displayName: 'Premium Owner 1' });
    premiumOwner2 = await createTestUser({ displayName: 'Premium Owner 2' });
    editor = await createTestUser({ displayName: 'Editor User' });
    viewer = await createTestUser({ displayName: 'Viewer User' });

    // Set usernames (required for sharing)
    await Promise.all([
      setUsernameForTestUser(premiumOwner),
      setUsernameForTestUser(premiumOwner2),
      setUsernameForTestUser(editor),
      setUsernameForTestUser(viewer),
    ]);

    // Grant premium to owners
    await db.grantPremiumByFirebaseUid(premiumOwner.uid);
    await db.grantPremiumByFirebaseUid(premiumOwner2.uid);
  });

  afterAll(async () => {
    await cleanupTestUsers([premiumOwner, premiumOwner2, editor, viewer]);
    await db.close();
  });

  // Helper to create a fresh budget
  async function createTestBudget(owner: TestUser): Promise<string> {
    // Clear budget creation log to avoid hitting monthly limit during tests
    await db.clearBudgetCreationLog(owner.uid);

    const response = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: `Expiration Test Budget ${Date.now()}` },
    });
    expect(response.status).toBe(201);
    return response.data.id;
  }

  // ============================================================================
  // OWNER DEMOTION TESTS (Other Premium Owners Exist)
  // ============================================================================

  describe('Owner Demotion (Other Premium Owners Exist)', () => {
    beforeEach(async () => {
      // Reset premium status
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);
      await db.grantPremiumByFirebaseUid(premiumOwner2.uid);

      // Create budget with two premium owners
      budgetId = await createTestBudget(premiumOwner);

      // Add second owner
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      await acceptBudgetInvite(premiumOwner2, budgetId);

      // Add editor
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budgetId);
    });

    it('should demote owner to editor when premium expires but other premium owners exist', async () => {
      // Revoke premium from first owner
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);

      // Trigger premium expiration handling
      const result = await db.triggerPremiumExpiration(premiumOwner.uid);

      // Verify result
      expect(result.budgetsProcessed).toBe(1);
      expect(result.ownerDemotions).toBe(1);
      expect(result.sharesRevoked).toBe(0);
      expect(result.errors).toHaveLength(0);

      // Verify permission change in database
      const access = await db.getBudgetAccess(budgetId, premiumOwner.uid);
      expect(access).not.toBeNull();
      expect(access!.permission).toBe('edit');

      // Verify other owner still has owner permission
      const owner2Access = await db.getBudgetAccess(
        budgetId,
        premiumOwner2.uid,
      );
      expect(owner2Access).not.toBeNull();
      expect(owner2Access!.permission).toBe('owner');

      // Verify editor still has access
      const editorAccess = await db.getBudgetAccess(budgetId, editor.uid);
      expect(editorAccess).not.toBeNull();
      expect(editorAccess!.permission).toBe('edit');
    });

    it('should send owner_demoted notification to demoted user', async () => {
      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.triggerPremiumExpiration(premiumOwner.uid);

      // Check for notification
      const notifications = await db.getNotificationsByType(
        premiumOwner.uid,
        'owner_demoted',
      );
      expect(notifications.length).toBeGreaterThanOrEqual(1);

      const notification = notifications[0];
      expect(notification.data.budgetId).toBe(budgetId);
      expect(notification.data.reason).toBe('premium_expired');
      expect(notification.data.newPermission).toBe('edit');
    });

    it('should not affect other users when owner is demoted', async () => {
      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.triggerPremiumExpiration(premiumOwner.uid);

      // Verify editor can still access budget via API
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: editor,
      });
      expect(response.status).toBe(200);
    });
  });

  // ============================================================================
  // SHARE REVOCATION TESTS (No Premium Owners Remain)
  // ============================================================================

  describe('Share Revocation (No Premium Owners Remain)', () => {
    beforeEach(async () => {
      // Reset premium status
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);

      // Create budget with single premium owner
      budgetId = await createTestBudget(premiumOwner);

      // Add editor and viewer
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: viewer.email, permission: 'view' },
      });
      await acceptBudgetInvite(editor, budgetId);
      await acceptBudgetInvite(viewer, budgetId);
    });

    it('should revoke all non-owner shares when premium expires and no other premium owners exist', async () => {
      // Revoke premium from the only owner
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);

      // Trigger premium expiration handling
      const result = await db.triggerPremiumExpiration(premiumOwner.uid);

      // Verify result
      expect(result.budgetsProcessed).toBe(1);
      expect(result.ownerDemotions).toBe(0);
      expect(result.sharesRevoked).toBe(2); // editor and viewer
      expect(result.errors).toHaveLength(0);

      // Verify owner still has access
      const ownerAccess = await db.getBudgetAccess(budgetId, premiumOwner.uid);
      expect(ownerAccess).not.toBeNull();
      expect(ownerAccess!.permission).toBe('owner');

      // Verify editor no longer has access
      const editorAccess = await db.getBudgetAccess(budgetId, editor.uid);
      expect(editorAccess).toBeNull();

      // Verify viewer no longer has access
      const viewerAccess = await db.getBudgetAccess(budgetId, viewer.uid);
      expect(viewerAccess).toBeNull();
    });

    it('should send access_revoked notifications to affected users', async () => {
      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.triggerPremiumExpiration(premiumOwner.uid);

      // Check for notifications
      const editorNotifications = await db.getNotificationsByType(
        editor.uid,
        'access_revoked',
      );
      expect(editorNotifications.length).toBeGreaterThanOrEqual(1);
      expect(editorNotifications[0].data.budgetId).toBe(budgetId);
      expect(editorNotifications[0].data.revokedByUsername).toContain(
        'subscription expired',
      );

      const viewerNotifications = await db.getNotificationsByType(
        viewer.uid,
        'access_revoked',
      );
      expect(viewerNotifications.length).toBeGreaterThanOrEqual(1);
      expect(viewerNotifications[0].data.budgetId).toBe(budgetId);
    });

    it('should prevent revoked users from accessing budget via API', async () => {
      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.triggerPremiumExpiration(premiumOwner.uid);

      // Verify editor cannot access budget
      const editorResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: editor,
      });
      expect(editorResponse.status).toBe(403);

      // Verify viewer cannot access budget
      const viewerResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: viewer,
      });
      expect(viewerResponse.status).toBe(403);
    });
  });

  // ============================================================================
  // EDGE CASES
  // ============================================================================

  describe('Edge Cases', () => {
    beforeEach(async () => {
      // Clean up all budgets from previous tests to ensure isolated test state
      await db.deleteAllBudgetsForUser(premiumOwner.uid);
      await db.deleteAllBudgetsForUser(premiumOwner2.uid);
    });

    it('should handle budget with no shares gracefully', async () => {
      // Reset premium status
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);

      // Create budget with no shares
      budgetId = await createTestBudget(premiumOwner);

      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      const result = await db.triggerPremiumExpiration(premiumOwner.uid);

      // Should process without errors
      expect(result.budgetsProcessed).toBe(1);
      expect(result.ownerDemotions).toBe(0);
      expect(result.sharesRevoked).toBe(0);
      expect(result.errors).toHaveLength(0);
    });

    it('should process multiple budgets owned by the same user', async () => {
      // Reset premium status
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);

      // Create first budget with shares
      const budget1Id = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budget1Id}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budget1Id);

      // Create second budget with shares
      const budget2Id = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budget2Id}/share`,
        user: premiumOwner,
        body: { email: viewer.email, permission: 'view' },
      });
      await acceptBudgetInvite(viewer, budget2Id);

      // Revoke premium and trigger expiration
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      const result = await db.triggerPremiumExpiration(premiumOwner.uid);

      // Should process all budgets
      expect(result.budgetsProcessed).toBeGreaterThanOrEqual(2);
      expect(result.sharesRevoked).toBeGreaterThanOrEqual(2); // At least the editor and viewer

      // Verify both budgets had their shares revoked
      const editorAccess = await db.getBudgetAccess(budget1Id, editor.uid);
      expect(editorAccess).toBeNull();

      const viewerAccess = await db.getBudgetAccess(budget2Id, viewer.uid);
      expect(viewerAccess).toBeNull();
    });

    it('should demote some budgets and revoke shares on others based on premium owners', async () => {
      // Reset premium status
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);
      await db.grantPremiumByFirebaseUid(premiumOwner2.uid);

      // Create budget1 with two premium owners
      const budget1Id = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budget1Id}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      await acceptBudgetInvite(premiumOwner2, budget1Id);

      // Create budget2 with only premiumOwner
      const budget2Id = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budget2Id}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budget2Id);

      // Revoke premium from premiumOwner (but premiumOwner2 still premium)
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      const result = await db.triggerPremiumExpiration(premiumOwner.uid);

      // Budget1: premiumOwner should be demoted (premiumOwner2 is still premium)
      expect(result.ownerDemotions).toBeGreaterThanOrEqual(1);

      // Budget2: shares should be revoked (no premium owners)
      expect(result.sharesRevoked).toBeGreaterThanOrEqual(1);

      // Verify budget1: premiumOwner demoted to edit
      const budget1Access = await db.getBudgetAccess(
        budget1Id,
        premiumOwner.uid,
      );
      expect(budget1Access!.permission).toBe('edit');

      // Verify budget2: editor's access was revoked
      const editorAccess = await db.getBudgetAccess(budget2Id, editor.uid);
      expect(editorAccess).toBeNull();
    });

    it('should keep at least one owner when two co-owners lose Premium concurrently', async () => {
      // Pins fn_prevent_owner_modification's FOR UPDATE serialization for the
      // demote-via-Premium-expiration path. demoteOwnerToEditor sets
      // app.user_id and runs an UPDATE inside a transaction; the BEFORE
      // UPDATE trigger acquires FOR UPDATE on all owner rows for the budget,
      // so two concurrent demote attempts on the same budget cannot both
      // succeed. The second one fails with LAST_OWNER_DEMOTION and rolls
      // back, leaving at least one owner intact.
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);
      await db.grantPremiumByFirebaseUid(premiumOwner2.uid);

      const sharedBudgetId = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        user: premiumOwner,
        body: { email: premiumOwner2.email, permission: 'owner' },
      });
      await acceptBudgetInvite(premiumOwner2, sharedBudgetId);

      // Both lose premium at "the same time"
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.revokePremiumByFirebaseUid(premiumOwner2.uid);

      // Fire both expiration handlers in parallel
      await Promise.all([
        db.triggerPremiumExpiration(premiumOwner.uid),
        db.triggerPremiumExpiration(premiumOwner2.uid),
      ]);

      // Invariant: the budget must still have at least one owner. With the
      // FOR UPDATE serialization, exactly one ends up demoted to editor and
      // the other remains owner; without it, both could be demoted, leaving
      // a budget with zero owners.
      const access1 = await db.getBudgetAccess(
        sharedBudgetId,
        premiumOwner.uid,
      );
      const access2 = await db.getBudgetAccess(
        sharedBudgetId,
        premiumOwner2.uid,
      );
      expect(access1).not.toBeNull();
      expect(access2).not.toBeNull();
      const ownerCount =
        (access1!.permission === 'owner' ? 1 : 0) +
        (access2!.permission === 'owner' ? 1 : 0);
      expect(ownerCount).toBeGreaterThanOrEqual(1);
    });

    it('should handle user who is not an owner of any budget', async () => {
      // Create a budget and share with editor (editor is not owner anywhere)
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);
      budgetId = await createTestBudget(premiumOwner);
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      await acceptBudgetInvite(editor, budgetId);

      // Trigger premium expiration for editor (who is not an owner anywhere)
      const result = await db.triggerPremiumExpiration(editor.uid);

      // Should complete without processing any budgets (editor doesn't own any)
      expect(result.budgetsProcessed).toBe(0);
      expect(result.ownerDemotions).toBe(0);
      expect(result.sharesRevoked).toBe(0);
      expect(result.errors).toHaveLength(0);

      // Editor should still have access to the budget
      const editorAccess = await db.getBudgetAccess(budgetId, editor.uid);
      expect(editorAccess).not.toBeNull();
      expect(editorAccess!.permission).toBe('edit');
    });
  });

  // ============================================================================
  // RE-SUBSCRIPTION TESTS
  // ============================================================================

  describe('Re-subscription After Expiration', () => {
    it('should allow user to share again after re-subscribing', async () => {
      // Reset and setup
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);
      budgetId = await createTestBudget(premiumOwner);

      // Expire and revoke shares
      await db.revokePremiumByFirebaseUid(premiumOwner.uid);
      await db.triggerPremiumExpiration(premiumOwner.uid);

      // Verify owner cannot share (not premium)
      const failedShareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      expect(failedShareResponse.status).toBe(403);

      // Re-subscribe
      await db.grantPremiumByFirebaseUid(premiumOwner.uid);

      // Should now be able to share
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: premiumOwner,
        body: { email: editor.email, permission: 'edit' },
      });
      expect(shareResponse.status).toBe(201);
    });
  });
});
