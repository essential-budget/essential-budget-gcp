import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  Notification,
  NotificationType,
  NotificationListResponse,
  NotificationResponseAction,
} from '@my-eb-app/shared/schemas';
import { redisService } from '../services/redis';
import { createNotificationChangeEvent } from '../types/events';

/**
 * Database row type for notifications
 */
interface NotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  data: Record<string, unknown>;
  read_at: Date | null;
  actioned_at: Date | null;
  response_action: NotificationResponseAction | null;
  created_at: Date;
}

/**
 * NotificationRepository - Handles notification persistence and retrieval
 *
 * Notifications are auto-pruned to keep only the last 100 per user (via database trigger).
 */
export class NotificationRepository extends BaseRepository<Notification> {
  /**
   * Transform database row to API format
   */
  private toApiFormat(row: NotificationRow): Notification {
    return {
      id: row.id,
      type: row.type,
      data: row.data,
      readAt: row.read_at?.toISOString() ?? null,
      actionedAt: row.actioned_at?.toISOString() ?? null,
      responseAction: row.response_action,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Get notifications for a user (most recent first, max 100)
   */
  async findByUserId(userId: string): Promise<NotificationListResponse> {
    // row-security-ignore: Query filtered by authenticated user_id
    const rows = await this.sqlClient<NotificationRow[]>`
      SELECT id, user_id, type, data, read_at, actioned_at, response_action, created_at
      FROM notifications
      WHERE user_id = ${userId}
      ORDER BY created_at DESC
      LIMIT 100
    `;

    const notifications = rows.map((row) => this.toApiFormat(row));

    // row-security-ignore: Query filtered by authenticated user_id
    const [countResult] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count
      FROM notifications
      WHERE user_id = ${userId} AND read_at IS NULL
    `;

    return {
      notifications,
      unreadCount: parseInt(countResult.count, 10),
    };
  }

  /**
   * Get unread notification count for a user
   */
  async getUnreadCount(userId: string): Promise<number> {
    // row-security-ignore: Query filtered by authenticated user_id
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count
      FROM notifications
      WHERE user_id = ${userId} AND read_at IS NULL
    `;

    return parseInt(result.count, 10);
  }

  /**
   * Mark notifications as read
   * Only marks notifications owned by the user
   */
  async markAsRead(userId: string, notificationIds: string[]): Promise<number> {
    // row-security-ignore: Update filtered by authenticated user_id
    const result = await this.sqlClient`
      UPDATE notifications
      SET read_at = NOW()
      WHERE user_id = ${userId}
        AND id = ANY(${notificationIds}::uuid[])
        AND read_at IS NULL
    `;

    return result.count;
  }

  /**
   * Mark a notification as actioned (user took action like accept/decline)
   * @param responseAction - The specific action taken (accepted, declined, declined_blocked)
   */
  async markAsActioned(
    userId: string,
    notificationId: string,
    responseAction?: NotificationResponseAction,
  ): Promise<void> {
    // row-security-ignore: Update filtered by authenticated user_id
    await this.sqlClient`
      UPDATE notifications
      SET
        actioned_at = NOW(),
        read_at = COALESCE(read_at, NOW()),
        response_action = ${responseAction ?? null}
      WHERE user_id = ${userId} AND id = ${notificationId}
    `;
  }

  /**
   * Create a notification for a user
   * Returns the created notification
   *
   * @param pgUserId - PostgreSQL user ID (for database storage)
   * @param type - Notification type
   * @param data - Notification data payload
   * @param firebaseUid - Firebase UID (for SSE routing). If not provided, SSE event won't be sent.
   */
  async create(
    pgUserId: string,
    type: NotificationType,
    data: Record<string, unknown>,
    firebaseUid?: string
  ): Promise<Notification> {
    // row-security-ignore: Insert with explicit user_id from authorized context
    const [row] = await this.sqlClient<[NotificationRow]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${pgUserId}, ${type}, ${this.sqlClient.json(data as never)})
      RETURNING id, user_id, type, data, read_at, actioned_at, response_action, created_at
    `;

    const notification = this.toApiFormat(row);

    // Publish SSE event if Firebase UID is provided
    if (firebaseUid) {
      console.log('[NotificationRepository] Publishing SSE event:', {
        firebaseUid,
        notificationId: notification.id,
        type: notification.type,
      });

      const event = createNotificationChangeEvent(firebaseUid, notification);
      console.log('[NotificationRepository] Event created:', {
        eventType: event.eventType,
        operation: event.operation,
        userId: event.userId,
      });

      redisService.publish('data-changes', event).catch((error) => {
        console.error('[NotificationRepository] Failed to publish SSE event:', error);
      });
    } else {
      console.log('[NotificationRepository] No firebaseUid provided, skipping SSE event');
    }

    return notification;
  }

  /**
   * Delete a notification
   * Only deletes if owned by the user
   */
  async delete(userId: string, notificationId: string): Promise<boolean> {
    // row-security-ignore: Delete filtered by authenticated user_id
    const result = await this.sqlClient`
      DELETE FROM notifications
      WHERE user_id = ${userId} AND id = ${notificationId}
    `;

    return result.count > 0;
  }

  /**
   * Find notification by ID (for verification)
   */
  async findById(notificationId: string): Promise<Notification | null> {
    // row-security-ignore: Internal lookup for notification verification
    const [row] = await this.sqlClient<[NotificationRow | undefined]>`
      SELECT id, user_id, type, data, read_at, actioned_at, response_action, created_at
      FROM notifications
      WHERE id = ${notificationId}
    `;

    if (!row) {
      return null;
    }

    return this.toApiFormat(row);
  }

  /**
   * Check if a user has a pending (not actioned) budget invite notification for a specific budget
   * Used to prevent duplicate invite notifications
   */
  async hasPendingBudgetInvite(userId: string, budgetId: string): Promise<boolean> {
    // row-security-ignore: Query filtered by user_id from authorized context
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM notifications
        WHERE user_id = ${userId}
          AND type = 'budget_invite'
          AND data->>'budgetId' = ${budgetId}
          AND actioned_at IS NULL
      ) as exists
    `;
    return result?.exists ?? false;
  }

  /**
   * Mark pending budget invite notifications as actioned when a share is revoked.
   * This prevents stale notifications from blocking future invites.
   */
  async markBudgetInviteAsActioned(userId: string, budgetId: string): Promise<void> {
    // row-security-ignore: Update filtered by user_id from authorized context
    const result = await this.sqlClient`
      UPDATE notifications
      SET actioned_at = NOW()
      WHERE user_id = ${userId}
        AND type = 'budget_invite'
        AND data->>'budgetId' = ${budgetId}
        AND actioned_at IS NULL
      RETURNING id
    `;
    console.log(`[Notification] markBudgetInviteAsActioned: userId=${userId}, budgetId=${budgetId}, updated=${result.length} rows`);
  }

  /**
   * Clean up stale budget_invite notifications where the invite no longer exists.
   * This handles legacy data and edge cases where cleanup didn't happen.
   *
   * A budget_invite notification is stale if:
   * - actioned_at IS NULL (not yet responded)
   * - The corresponding budget_access record (by inviteId) either:
   *   - Doesn't exist (was deleted when access was revoked)
   *   - Has accepted_at or rejected_at set (already responded)
   */
  async cleanupStaleBudgetInvites(userId: string): Promise<number> {
    // row-security-ignore: Update filtered by user_id from authorized context
    // Use a CTE to safely extract and validate inviteIds before casting
    const result = await this.sqlClient`
      WITH pending_invites AS (
        SELECT n.id, n.data->>'inviteId' as invite_id
        FROM notifications n
        WHERE n.user_id = ${userId}
          AND n.type = 'budget_invite'
          AND n.actioned_at IS NULL
          AND n.data->>'inviteId' IS NOT NULL
      ),
      stale_invites AS (
        SELECT pi.id
        FROM pending_invites pi
        WHERE NOT EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.id::text = pi.invite_id
            AND ba.shared_with_user_id = ${userId}
            AND ba.accepted_at IS NULL
            AND ba.rejected_at IS NULL
        )
      )
      UPDATE notifications n
      SET actioned_at = NOW(), read_at = COALESCE(read_at, NOW())
      FROM stale_invites si
      WHERE n.id = si.id
      RETURNING n.id
    `;

    if (result.length > 0) {
      console.log(`[Notification] cleanupStaleBudgetInvites: userId=${userId}, cleaned=${result.length} stale notifications`);
    }

    return result.length;
  }

  /**
   * Creates a notification for Plaid re-authentication required.
   * Idempotent: won't create duplicate if unread notification exists for same item.
   *
   * @param pgUserId - PostgreSQL user ID
   * @param itemId - Our internal Plaid item UUID
   * @param institutionName - Bank name for display
   * @param reason - Why re-auth is needed
   * @param firebaseUid - Firebase UID for SSE routing (optional)
   */
  async createPlaidReauthNotification(
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    reason: 'login_required' | 'permission_revoked',
    firebaseUid?: string
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';

    // Check for existing unread notification for this item
    // row-security-ignore: Internal idempotency check by user_id
    const existing = await this.sqlClient`
      SELECT id FROM notifications
      WHERE user_id = ${pgUserId}::uuid
        AND type = 'plaid_reauth_required'
        AND data->>'itemId' = ${itemId}
        AND read_at IS NULL
    `;

    // Don't create duplicate notifications
    if (existing.length > 0) {
      return;
    }

    // Create the notification using the existing create method
    await this.create(
      pgUserId,
      'plaid_reauth_required',
      {
        itemId,
        institutionName: bankName,
        reason,
      },
      firebaseUid
    );
  }

  /**
   * Creates a notification for Plaid consent expiring.
   * Idempotent: won't create duplicate if unread notification exists for same item.
   *
   * @param pgUserId - PostgreSQL user ID
   * @param itemId - Our internal Plaid item UUID
   * @param institutionName - Bank name for display
   * @param expirationDate - When consent expires (optional)
   * @param firebaseUid - Firebase UID for SSE routing (optional)
   */
  async createPlaidConsentExpiringNotification(
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    expirationDate?: Date,
    firebaseUid?: string
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';

    // Check for existing unread notification for this item
    // row-security-ignore: Internal idempotency check by user_id
    const existing = await this.sqlClient`
      SELECT id FROM notifications
      WHERE user_id = ${pgUserId}::uuid
        AND type = 'plaid_consent_expiring'
        AND data->>'itemId' = ${itemId}
        AND read_at IS NULL
    `;

    if (existing.length > 0) {
      return;
    }

    await this.create(
      pgUserId,
      'plaid_consent_expiring',
      {
        itemId,
        institutionName: bankName,
        expirationDate: expirationDate?.toISOString(),
      },
      firebaseUid
    );
  }

  /**
   * Marks Plaid notifications as actioned when user successfully re-authenticates.
   * Clears both reauth-required and consent-expiring notifications for the item.
   *
   * @param pgUserId - PostgreSQL user ID
   * @param itemId - Our internal Plaid item UUID
   */
  async markPlaidNotificationsActioned(
    pgUserId: string,
    itemId: string
  ): Promise<void> {
    // row-security-ignore: Update filtered by authenticated user_id
    await this.sqlClient`
      UPDATE notifications
      SET
        actioned_at = NOW(),
        read_at = COALESCE(read_at, NOW())
      WHERE user_id = ${pgUserId}::uuid
        AND type IN ('plaid_reauth_required', 'plaid_consent_expiring')
        AND data->>'itemId' = ${itemId}
        AND actioned_at IS NULL
    `;
  }

  /**
   * Creates a notification when a Plaid connection self-heals (LOGIN_REPAIRED).
   * Also marks any existing reauth-required notifications as actioned.
   *
   * @param pgUserId - PostgreSQL user ID
   * @param itemId - Our internal Plaid item UUID
   * @param institutionName - Bank name for display
   * @param firebaseUid - Firebase UID for SSE routing (optional)
   */
  async createPlaidConnectionRestoredNotification(
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    firebaseUid?: string
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';

    // First, mark any existing reauth notifications as actioned
    // since the connection is now working
    await this.markPlaidNotificationsActioned(pgUserId, itemId);

    // Create the positive notification
    await this.create(
      pgUserId,
      'plaid_connection_restored',
      {
        itemId,
        institutionName: bankName,
      },
      firebaseUid
    );
  }
}

/**
 * Factory function to create a new NotificationRepository instance
 */
export function createNotificationRepository(
  options?: RepositoryOptions
): NotificationRepository {
  return new NotificationRepository(options);
}
