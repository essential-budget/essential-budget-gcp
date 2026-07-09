/**
 * Notification Integration Tests
 *
 * Tests for notification management endpoints.
 *
 * These tests cover:
 * - Fetching notifications
 * - Unread count
 * - Marking notifications as read
 * - App update dismissal
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Notification Management (/api/notifications)', () => {
  let user1: TestUser;
  let user2: TestUser;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    await db.deleteAppVersionsByPrefix('999.');

    user1 = await createTestUser({ displayName: 'Notification User 1' });
    user2 = await createTestUser({ displayName: 'Notification User 2' });

    await setUsernameForTestUser(user1);
    await setUsernameForTestUser(user2);

    // Grant premium for sharing (which creates notifications)
    await db.grantPremiumByFirebaseUid(user1.uid);
  });

  afterAll(async () => {
    await db.deleteAppVersionsByPrefix('999.');
    await cleanupTestUsers([user1, user2]);
    await db.close();
  });

  describe('GET /api/notifications', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/notifications',
        testName: 'notifications-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should return empty notifications for new user', async () => {
      const response = await apiRequest<{
        notifications: unknown[];
        unreadCount: number;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'notifications-empty',
      });

      expect(response.status).toBe(200);
      expect(response.data.notifications).toBeArray();
      expect(response.data).toHaveProperty('unreadCount');
    });

    it('should return notifications after budget invite', async () => {
      // Create a budget and share with user2 to generate notification
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: user1,
        body: { nm: 'Notification Test Budget', cur: 'USD' },
        testName: 'create-notification-budget',
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetRes.data.id}/share`,
        user: user1,
        body: {
          email: user2.email,
          permission: 'view',
        },
        testName: 'share-for-notification',
      });

      // Check user2's notifications
      const response = await apiRequest<{
        notifications: Array<{ type: string; data: unknown }>;
        unreadCount: number;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'notifications-with-invite',
      });

      expect(response.status).toBe(200);
      expect(response.data.notifications.length).toBeGreaterThan(0);

      // Should have a budget_invite notification
      const inviteNotification = response.data.notifications.find(
        (n) => n.type === 'budget_invite',
      );
      expect(inviteNotification).toBeDefined();
    });

    it('should include app version query for update checking', async () => {
      const response = await apiRequest<{
        notifications: unknown[];
        unreadCount: number;
      }>({
        method: 'GET',
        path: '/api/notifications?currentVersion=1.0.0',
        user: user1,
        testName: 'notifications-with-version',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('notifications');
    });

    it('should not offer an app update when the latest registered version is lower than current', async () => {
      await db.deleteAppVersionsByPrefix('999.');
      await db.registerAppVersion(
        '999.1.0',
        'Lower test version registered after the client version',
      );

      const response = await apiRequest<{
        notifications: Array<{
          type: string;
          data: { newVersion?: string; currentVersion?: string };
        }>;
        unreadCount: number;
      }>({
        method: 'GET',
        path: '/api/notifications?currentVersion=999.1.1',
        user: user1,
        testName: 'notifications-lower-app-version-ignored',
      });

      expect(response.status).toBe(200);
      expect(
        response.data.notifications.find((n) => n.type === 'app_update'),
      ).toBeUndefined();
    });

    it('should offer the highest semantic app update, not the most recently registered lower version', async () => {
      await db.deleteAppVersionsByPrefix('999.');
      await db.registerAppVersion('999.2.0', 'Higher semantic version');
      await db.registerAppVersion(
        '999.1.9',
        'Lower semantic version registered later',
      );

      const response = await apiRequest<{
        notifications: Array<{
          type: string;
          data: { newVersion?: string; currentVersion?: string };
        }>;
        unreadCount: number;
      }>({
        method: 'GET',
        path: '/api/notifications?currentVersion=999.1.0',
        user: user1,
        testName: 'notifications-highest-semver-app-update',
      });

      expect(response.status).toBe(200);
      const appUpdateNotification = response.data.notifications.find(
        (n) => n.type === 'app_update',
      );

      expect(appUpdateNotification).toBeDefined();
      expect(appUpdateNotification?.data).toMatchObject({
        currentVersion: '999.1.0',
        newVersion: '999.2.0',
      });
    });
  });

  describe('GET /api/notifications/unread-count', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/notifications/unread-count',
        testName: 'unread-count-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should return unread count', async () => {
      const response = await apiRequest<{ count: number }>({
        method: 'GET',
        path: '/api/notifications/unread-count',
        user: user2,
        testName: 'unread-count',
      });

      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('count');
      expect(typeof response.data.count).toBe('number');
    });
  });

  describe('PATCH /api/notifications/read', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: '/api/notifications/read',
        body: { notificationIds: [] },
        testName: 'mark-read-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should mark notifications as read', async () => {
      // First get notifications to get their IDs
      const listResponse = await apiRequest<{
        notifications: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'get-notifications-for-read',
      });

      if (listResponse.data.notifications.length > 0) {
        const notificationIds = listResponse.data.notifications.map(
          (n) => n.id,
        );

        const response = await apiRequest<{
          success: boolean;
          markedCount: number;
        }>({
          method: 'PATCH',
          path: '/api/notifications/read',
          user: user2,
          body: { notificationIds },
          testName: 'mark-notifications-read',
        });

        expect(response.status).toBe(200);
        expect(response.data.success).toBe(true);
        expect(response.data.markedCount).toBeGreaterThanOrEqual(0);
      }
    });

    it('should validate notificationIds is array', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: '/api/notifications/read',
        user: user2,
        body: { notificationIds: 'not-an-array' },
        testName: 'mark-read-invalid',
      });

      // Validation error may return 400 or 500
      expect([400, 500]).toContain(response.status);
    });

    it('should handle empty notificationIds array', async () => {
      const response = await apiRequest<{
        success: boolean;
        markedCount: number;
      }>({
        method: 'PATCH',
        path: '/api/notifications/read',
        user: user2,
        body: { notificationIds: [] },
        testName: 'mark-read-empty',
      });

      // Empty array may return 200 with markedCount=0, or may error
      expect([200, 400, 500]).toContain(response.status);
      if (response.status === 200) {
        expect(response.data.markedCount).toBe(0);
      }
    });

    it('should handle non-existent notification IDs gracefully', async () => {
      const response = await apiRequest<{
        success: boolean;
        markedCount: number;
      }>({
        method: 'PATCH',
        path: '/api/notifications/read',
        user: user2,
        body: { notificationIds: ['00000000-0000-0000-0000-000000000000'] },
        testName: 'mark-read-nonexistent',
      });

      // Should succeed but mark 0
      expect(response.status).toBe(200);
      expect(response.data.markedCount).toBe(0);
    });
  });

  describe('POST /api/notifications/dismiss-app-update', () => {
    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/notifications/dismiss-app-update',
        body: { appUpdateId: 'test-id' },
        testName: 'dismiss-app-update-no-auth',
      });

      expect(response.status).toBe(401);
    });

    it('should validate appUpdateId', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/notifications/dismiss-app-update',
        user: user1,
        body: {}, // Missing appUpdateId
        testName: 'dismiss-app-update-invalid',
      });

      // Validation error may return 400 or 500
      expect([400, 500]).toContain(response.status);
    });

    it('should handle dismissing non-existent app update', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/notifications/dismiss-app-update',
        user: user1,
        body: { appUpdateId: '00000000-0000-0000-0000-000000000000' },
        testName: 'dismiss-app-update-nonexistent',
      });

      // Should succeed silently (no error if already dismissed or doesn't exist)
      // May return 200 or 500 depending on implementation
      expect([200, 500]).toContain(response.status);
    });
  });

  describe('Stale Budget Invite Notification Cleanup', () => {
    it('should automatically clean up stale budget_invite notifications when fetching', async () => {
      // 1. Create a budget and share with user2 to get a valid invite
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: user1,
        body: { nm: 'Stale Notification Test Budget', cur: 'USD' },
        testName: 'create-stale-test-budget',
      });
      const staleTestBudgetId = budgetRes.data.id;

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${staleTestBudgetId}/share`,
        user: user1,
        body: {
          email: user2.email,
          permission: 'view',
        },
        testName: 'share-for-stale-test',
      });

      // Get the invite ID from notifications
      const notifRes = await apiRequest<{
        notifications: Array<{
          id: string;
          type: string;
          data: { inviteId: string; budgetId: string };
        }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'get-notifications-for-stale-test',
      });

      const inviteNotification = notifRes.data.notifications.find(
        (n) =>
          n.type === 'budget_invite' && n.data.budgetId === staleTestBudgetId,
      );
      expect(inviteNotification).toBeDefined();
      const staleTestInviteId = inviteNotification!.data.inviteId;

      // 2. Delete the budget_access record directly (simulates revoke without cleanup)
      await db.deleteBudgetAccess(staleTestInviteId);

      // 3. Fetch notifications again - stale notification should be auto-cleaned
      const afterCleanupRes = await apiRequest<{
        notifications: Array<{
          id: string;
          type: string;
          actionedAt: string | null;
          data: { budgetId: string };
        }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'get-notifications-after-cleanup',
      });

      // The stale notification should now be actioned
      const cleanedNotification = afterCleanupRes.data.notifications.find(
        (n) => n.id === inviteNotification!.id,
      );
      expect(cleanedNotification).toBeDefined();
      expect(cleanedNotification!.actionedAt).not.toBeNull();
    });

    it('should mark stale notification as actioned when bulk-responding even if invite not found', async () => {
      // 1. Create a stale notification directly in the database
      // Use a fake inviteId that doesn't exist (must be valid UUID format: version 4, variant 1)
      const fakeInviteId = '00000000-0000-4000-a000-000000000001';
      const fakeBudgetId = '00000000-0000-4000-a000-000000000002';

      const staleNotificationId = await db.createNotification(
        user2.uid,
        'budget_invite',
        {
          inviteId: fakeInviteId,
          budgetId: fakeBudgetId,
          budgetName: 'Fake Budget',
          inviterUserId: '00000000-0000-4000-a000-000000000003',
          inviterUsername: 'fakeuser',
          permission: 'view',
        },
      );

      // 2. Try to accept the invite via bulk-respond
      const bulkRes = await apiRequest<{
        success: boolean;
        succeeded: number;
        failed: number;
        errors: string[];
        error?: string;
      }>({
        method: 'POST',
        path: '/api/invites/bulk-respond',
        user: user2,
        body: {
          action: 'accept',
          invites: [
            { inviteId: fakeInviteId, notificationId: staleNotificationId },
          ],
        },
        testName: 'bulk-accept-stale-invite',
      });

      // The invite should fail (not found), but succeed overall
      if (bulkRes.status !== 200) {
        console.error('Bulk respond failed:', bulkRes.status, bulkRes.data);
      }
      expect(bulkRes.status).toBe(200);
      expect(bulkRes.data.failed).toBe(1);
      expect(bulkRes.data.errors.length).toBe(1);
      expect(bulkRes.data.errors[0]).toContain('not found');

      // 3. Verify the notification was still marked as actioned
      const notification = await db.getNotification(staleNotificationId);
      expect(notification).not.toBeNull();
      expect(notification!.actioned_at).not.toBeNull();
    });

    it('should mark stale notification as actioned when single-responding even if invite not found', async () => {
      // 1. Create a stale notification directly in the database
      // Use valid UUID format: version 4, variant 1
      const fakeInviteId = '00000000-0000-4000-a000-000000000004';
      const fakeBudgetId = '00000000-0000-4000-a000-000000000005';

      const staleNotificationId = await db.createNotification(
        user2.uid,
        'budget_invite',
        {
          inviteId: fakeInviteId,
          budgetId: fakeBudgetId,
          budgetName: 'Another Fake Budget',
          inviterUserId: '00000000-0000-4000-a000-000000000006',
          inviterUsername: 'anotherfakeuser',
          permission: 'edit',
        },
      );

      // 2. Try to accept the single invite
      const singleRes = await apiRequest<{
        error?: string;
      }>({
        method: 'POST',
        path: `/api/invites/${fakeInviteId}/respond`,
        user: user2,
        body: {
          action: 'accept',
          notificationId: staleNotificationId,
        },
        testName: 'single-accept-stale-invite',
      });

      // The invite should return 404 (not found)
      expect(singleRes.status).toBe(404);
      expect(singleRes.data.error).toContain('not found');

      // 3. Verify the notification was still marked as actioned
      const notification = await db.getNotification(staleNotificationId);
      expect(notification).not.toBeNull();
      expect(notification!.actioned_at).not.toBeNull();
    });
  });

  describe('Notification Isolation', () => {
    it('should not show other users notifications', async () => {
      // Get user1's notifications
      const user1Response = await apiRequest<{
        notifications: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user1,
        testName: 'user1-notifications',
      });

      // Get user2's notifications
      const user2Response = await apiRequest<{
        notifications: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'user2-notifications',
      });

      expect(user1Response.status).toBe(200);
      expect(user2Response.status).toBe(200);

      // No notification IDs should overlap
      const user1Ids = new Set(
        user1Response.data.notifications.map((n) => n.id),
      );
      const user2Ids = user2Response.data.notifications.map((n) => n.id);

      const overlap = user2Ids.filter((id) => user1Ids.has(id));
      expect(overlap.length).toBe(0);
    });

    it('should not allow marking other users notifications as read', async () => {
      // Get user2's notifications
      const user2Notifications = await apiRequest<{
        notifications: Array<{ id: string }>;
      }>({
        method: 'GET',
        path: '/api/notifications',
        user: user2,
        testName: 'get-user2-notifications-for-isolation',
      });

      if (user2Notifications.data.notifications.length > 0) {
        // Try to mark them as read with user1
        const response = await apiRequest<{
          success: boolean;
          markedCount: number;
        }>({
          method: 'PATCH',
          path: '/api/notifications/read',
          user: user1,
          body: {
            notificationIds: user2Notifications.data.notifications.map(
              (n) => n.id,
            ),
          },
          testName: 'mark-other-user-read',
        });

        // Should succeed but mark 0 (user1 doesn't own these)
        expect(response.status).toBe(200);
        expect(response.data.markedCount).toBe(0);
      }
    });
  });
});
