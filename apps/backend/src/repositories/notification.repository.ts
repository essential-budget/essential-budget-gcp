import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  Notification,
  NotificationType,
  NotificationListResponse,
  NotificationResponseAction,
} from '@my-eb-app/shared/schemas';
import { redisService } from '../services/redis';
import { createNotificationChangeEvent } from '../types/events';
import { dispatchPushForNotification } from '../services/push-dispatch.service';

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
 * Receipt push cadence (Plan 2 2.0c, decision 5: ~2/month opt-in cap). The
 * price-low creator counts BOTH receipt push types in the current calendar
 * month against this, so a January user who got the annual announcement gets at
 * most one more price-low that month.
 */
export const RECEIPT_PUSH_MONTHLY_CAP = 2;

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
    firebaseUid?: string,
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
        console.error(
          '[NotificationRepository] Failed to publish SSE event:',
          error,
        );
      });
    } else {
      console.log(
        '[NotificationRepository] No firebaseUid provided, skipping SSE event',
      );
    }

    // Second delivery channel: web push. Fire-and-forget; a push failure
    // must never fail the mutation that created this notification.
    dispatchPushForNotification(pgUserId, notification).catch((error) => {
      console.error(
        '[NotificationRepository] Push dispatch failed (non-fatal):',
        error,
      );
    });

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
  async hasPendingBudgetInvite(
    userId: string,
    budgetId: string,
  ): Promise<boolean> {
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
  async markBudgetInviteAsActioned(
    userId: string,
    budgetId: string,
  ): Promise<void> {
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
    console.log(
      `[Notification] markBudgetInviteAsActioned: userId=${userId}, budgetId=${budgetId}, updated=${result.length} rows`,
    );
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
      console.log(
        `[Notification] cleanupStaleBudgetInvites: userId=${userId}, cleaned=${result.length} stale notifications`,
      );
    }

    return result.length;
  }

  /**
   * Creates a notification for Plaid re-authentication required.
   *
   * Idempotency is enforced by the partial unique index
   * `idx_notifications_unread_item_unique` (migration 060), keyed on
   * (user_id, type, data->>'itemId') WHERE read_at IS NULL. The INSERT
   * uses ON CONFLICT DO NOTHING so two concurrent Plaid webhook
   * deliveries (Plaid retries are at-least-once) cannot produce duplicate
   * unread rows even when both observe no existing row.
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
    reason: 'login_required' | 'permission_revoked' | 'connection_ended',
    firebaseUid?: string,
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';
    await this.createPlaidNotificationIdempotent(
      pgUserId,
      'plaid_reauth_required',
      { itemId, institutionName: bankName, reason },
      firebaseUid,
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
    firebaseUid?: string,
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';
    await this.createPlaidNotificationIdempotent(
      pgUserId,
      'plaid_consent_expiring',
      {
        itemId,
        institutionName: bankName,
        expirationDate: expirationDate?.toISOString(),
      },
      firebaseUid,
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
    itemId: string,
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
    firebaseUid?: string,
  ): Promise<void> {
    const bankName = institutionName || 'Your bank';

    // First, mark any existing reauth notifications as actioned
    // since the connection is now working
    await this.markPlaidNotificationsActioned(pgUserId, itemId);

    // Race-safe idempotency via the partial unique index — see
    // createPlaidNotificationIdempotent below for the details. Without
    // this, two concurrent LOGIN_REPAIRED webhook deliveries could each
    // observe no unread row and both insert.
    await this.createPlaidNotificationIdempotent(
      pgUserId,
      'plaid_connection_restored',
      { itemId, institutionName: bankName },
      firebaseUid,
    );
  }

  /**
   * Create the daily bill-due digest notification. Returns true when a row
   * was inserted, false when suppressed as a duplicate.
   *
   * Idempotency: the partial unique index
   * `idx_notifications_unread_digest_unique` (migration 068) keys on
   * (user_id, type, data->>'digestDate') WHERE read_at IS NULL AND
   * type = 'bill_due_digest'. ON CONFLICT DO NOTHING makes the hourly cron
   * plus Cloud Scheduler retries race-safe: one unread digest per user per
   * local day. SSE fan-out and push dispatch happen ONLY on actual insert,
   * so a duplicate can never double-alert.
   */
  async createBillDueDigestNotification(
    pgUserId: string,
    data: { digestDate: string } & Record<string, unknown>,
    firebaseUid?: string,
  ): Promise<boolean> {
    if (typeof data?.digestDate !== 'string' || data.digestDate.length === 0) {
      throw new Error(
        'createBillDueDigestNotification requires data.digestDate (YYYY-MM-DD); it is the idempotency key.',
      );
    }

    // row-security-ignore: Insert with explicit user_id from authorized context
    const rows = await this.sqlClient<NotificationRow[]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${pgUserId}, 'bill_due_digest', ${this.sqlClient.json(data as never)})
      ON CONFLICT (user_id, type, (data->>'digestDate'))
        WHERE read_at IS NULL AND type = 'bill_due_digest'
      DO NOTHING
      RETURNING id, user_id, type, data, read_at, actioned_at, response_action, created_at
    `;

    if (rows.length === 0) {
      return false;
    }

    const notification = this.toApiFormat(rows[0]);

    if (firebaseUid) {
      const event = createNotificationChangeEvent(firebaseUid, notification);
      redisService.publish('data-changes', event).catch((error) => {
        console.error(
          '[NotificationRepository] Failed to publish SSE event:',
          error,
        );
      });
    }

    dispatchPushForNotification(pgUserId, notification).catch((error) => {
      console.error(
        '[NotificationRepository] Push dispatch failed (non-fatal):',
        error,
      );
    });

    return true;
  }

  /**
   * "Lowest price you've seen" retention push (Plan 2 2.0c). Rate-limited to
   * RECEIPT_PUSH_MONTHLY_CAP receipt pushes per user per calendar month
   * (decision 5's ~2/month cap), counting BOTH receipt push types. Returns true
   * when a row was inserted and a push dispatched, false when capped. The caller
   * (the parse worker) is fire-and-forget, so a non-fatal cap just skips.
   *
   * The count-then-insert is not atomic: two scans hitting a new low in the same
   * instant could both pass and produce a third push in a month. The cap is a
   * soft "~2/month" guideline, so that bound is acceptable and unguarded.
   */
  async createReceiptPriceLowNotification(
    pgUserId: string,
    data: {
      budgetId: string;
      product: string;
      productName: string;
      priceCents: number;
      currency: string;
    } & Record<string, unknown>,
    firebaseUid?: string,
  ): Promise<boolean> {
    // row-security-ignore: Count for an explicit, authorized user_id
    const [{ count }] = await this.sqlClient<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count FROM notifications
      WHERE user_id = ${pgUserId}
        AND type IN ('receipt_price_low', 'receipt_recap_annual')
        AND created_at >= date_trunc('month', now())
    `;
    if (count >= RECEIPT_PUSH_MONTHLY_CAP) {
      return false;
    }

    // row-security-ignore: Insert with explicit user_id from authorized context
    const rows = await this.sqlClient<NotificationRow[]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${pgUserId}, 'receipt_price_low', ${this.sqlClient.json(data as never)})
      RETURNING id, user_id, type, data, read_at, actioned_at, response_action, created_at
    `;

    const notification = this.toApiFormat(rows[0]);

    if (firebaseUid) {
      const event = createNotificationChangeEvent(firebaseUid, notification);
      redisService.publish('data-changes', event).catch((error) => {
        console.error(
          '[NotificationRepository] Failed to publish SSE event:',
          error,
        );
      });
    }

    dispatchPushForNotification(pgUserId, notification).catch((error) => {
      console.error(
        '[NotificationRepository] Push dispatch failed (non-fatal):',
        error,
      );
    });

    return true;
  }

  /**
   * "Your Year in Receipts is ready" announcement (Plan 2 2.0c, decision 5).
   * Idempotent per user per year via a pre-check on data->>'year'. The January
   * cron runs once a year, so a partial unique index (as bill-due needs for its
   * hourly cadence) is unnecessary; the pre-check plus once-yearly cadence makes
   * a duplicate vanishingly unlikely. Returns true when a row was inserted.
   */
  async createReceiptRecapAnnualNotification(
    pgUserId: string,
    data: { budgetId: string; year: string } & Record<string, unknown>,
    firebaseUid?: string,
  ): Promise<boolean> {
    if (typeof data?.year !== 'string' || data.year.length === 0) {
      throw new Error(
        'createReceiptRecapAnnualNotification requires data.year (YYYY); it is the idempotency key.',
      );
    }

    // row-security-ignore: Pre-check for an explicit, authorized user_id
    const existing = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT true AS exists FROM notifications
      WHERE user_id = ${pgUserId}
        AND type = 'receipt_recap_annual'
        AND data->>'year' = ${data.year}
      LIMIT 1
    `;
    if (existing.length > 0) {
      return false;
    }

    // row-security-ignore: Insert with explicit user_id from authorized context
    const rows = await this.sqlClient<NotificationRow[]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${pgUserId}, 'receipt_recap_annual', ${this.sqlClient.json(data as never)})
      RETURNING id, user_id, type, data, read_at, actioned_at, response_action, created_at
    `;

    const notification = this.toApiFormat(rows[0]);

    if (firebaseUid) {
      const event = createNotificationChangeEvent(firebaseUid, notification);
      redisService.publish('data-changes', event).catch((error) => {
        console.error(
          '[NotificationRepository] Failed to publish SSE event:',
          error,
        );
      });
    }

    dispatchPushForNotification(pgUserId, notification).catch((error) => {
      console.error(
        '[NotificationRepository] Push dispatch failed (non-fatal):',
        error,
      );
    });

    return true;
  }

  /**
   * Insert a notification, suppressing duplicates against the partial
   * unique index `idx_notifications_unread_item_unique` (migration 060).
   * The index keys on (user_id, type, data->>'itemId') WHERE read_at IS
   * NULL, so this method only enforces idempotency for notification types
   * that carry an `itemId` in their data payload — which today is the
   * three Plaid notification types and any future type that adopts the
   * same shape.
   *
   * If a duplicate is suppressed (ON CONFLICT DO NOTHING fires), the
   * RETURNING clause produces no row and the SSE fan-out is skipped: the
   * consumer that won the race already published their event, so a second
   * one would just be noise.
   *
   * **Hard precondition (LOW 4):** `data.itemId` MUST be a string. The
   * partial unique index keys on `(data->>'itemId')`, and Postgres treats
   * two NULLs as distinct -- so a future non-Plaid notification type
   * calling this method without `itemId` would silently allow duplicate
   * rows. The runtime assert below makes that misuse loud at the call
   * site instead of letting it leak through into a quiet duplicate.
   */
  private async createPlaidNotificationIdempotent(
    pgUserId: string,
    type: NotificationType,
    data: { itemId: string } & Record<string, unknown>,
    firebaseUid?: string,
  ): Promise<void> {
    if (typeof data?.itemId !== 'string' || data.itemId.length === 0) {
      throw new Error(
        'createPlaidNotificationIdempotent requires data.itemId (string). The partial unique index ' +
          'idx_notifications_unread_item_unique keys on data->>itemId; without it, duplicates would not be deduped.',
      );
    }

    // row-security-ignore: Insert with explicit user_id from authorized context
    const rows = await this.sqlClient<NotificationRow[]>`
      INSERT INTO notifications (user_id, type, data)
      VALUES (${pgUserId}, ${type}, ${this.sqlClient.json(data as never)})
      ON CONFLICT (user_id, type, (data->>'itemId')) WHERE read_at IS NULL
      DO NOTHING
      RETURNING id, user_id, type, data, read_at, actioned_at, response_action, created_at
    `;

    if (rows.length === 0) {
      // Duplicate suppressed by the partial unique index. The
      // race-winning insert (or an existing unread row) is the canonical
      // notification for this user/item; nothing to publish here.
      return;
    }

    const notification = this.toApiFormat(rows[0]);

    if (firebaseUid) {
      const event = createNotificationChangeEvent(firebaseUid, notification);
      redisService.publish('data-changes', event).catch((error) => {
        console.error(
          '[NotificationRepository] Failed to publish SSE event:',
          error,
        );
      });
    }

    // Push only fires when a row was actually inserted (we returned above
    // on conflict), so webhook retries cannot double-push. Fire-and-forget.
    dispatchPushForNotification(pgUserId, notification).catch((error) => {
      console.error(
        '[NotificationRepository] Push dispatch failed (non-fatal):',
        error,
      );
    });
  }
}

/**
 * Factory function to create a new NotificationRepository instance
 */
export function createNotificationRepository(
  options?: RepositoryOptions,
): NotificationRepository {
  return new NotificationRepository(options);
}
