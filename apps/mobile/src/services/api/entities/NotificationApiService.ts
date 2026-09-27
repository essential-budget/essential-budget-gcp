/**
 * NotificationApiService - Handles notification API calls
 *
 * Provides methods for:
 * - Fetching user notifications
 * - Getting unread count
 * - Marking notifications as read
 * - Responding to budget invites
 * - Blocking users
 * - Flagging budgets
 */

import { ApiClient } from '../ApiClient';
import type {
  NotificationListResponse,
  MarkNotificationsReadResponse,
  PendingInvite,
  RespondToInviteResponse,
  BulkRespondToInvitesResponse,
  InviteAction,
  BlockedUser,
  BlockReason,
  FlagReason,
  FlagBudgetRecord,
} from '@my-eb-app/shared/schemas';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

const MAX_MARK_READ_IDS_PER_REQUEST = 100;

/**
 * Per-attempt deadline for the notification reads the bell waits on (the list
 * here, the alert preferences in PushApiService). The ApiClient default (30s
 * per attempt, 3 attempts) kept the panel on a spinner for well over 30s when
 * the API was unreachable (D-148); two 10s attempts reach the visible error
 * with its Retry in about 21s at worst. Both are idempotent GETs.
 */
export const NOTIFICATION_READ_REQUEST_OPTIONS = {
  timeoutMs: 10_000,
  maxRetries: 2,
} as const;

/**
 * Response from block user endpoint
 */
interface BlockUserResponse {
  blockedUser: BlockedUser;
}

/**
 * API service for notifications and related features
 */
export class NotificationApiService {
  private static instance: NotificationApiService;
  private client = ApiClient.getInstance();

  private constructor() {}

  static getInstance(): NotificationApiService {
    if (!NotificationApiService.instance) {
      NotificationApiService.instance = new NotificationApiService();
    }
    return NotificationApiService.instance;
  }

  // ============================================================================
  // NOTIFICATIONS
  // ============================================================================

  /**
   * Get notifications for the current user
   *
   * @param currentVersion - User's current app version (for merging pending app updates)
   */
  async getNotifications(
    currentVersion?: string,
  ): Promise<NotificationListResponse> {
    const url = currentVersion
      ? `/api/notifications?currentVersion=${encodeURIComponent(currentVersion)}`
      : '/api/notifications';
    return this.client.request<NotificationListResponse>(
      'GET',
      url,
      undefined,
      NOTIFICATION_READ_REQUEST_OPTIONS,
    );
  }

  /**
   * Get unread notification count
   */
  async getUnreadCount(): Promise<number> {
    const response = await this.client.request<{ count: number }>(
      'GET',
      '/api/notifications/unread-count',
    );
    return response.count;
  }

  /**
   * Mark notifications as read
   */
  async markAsRead(
    notificationIds: string[],
  ): Promise<MarkNotificationsReadResponse> {
    if (notificationIds.length === 0) {
      return { success: true, markedCount: 0 };
    }

    let markedCount = 0;

    for (
      let index = 0;
      index < notificationIds.length;
      index += MAX_MARK_READ_IDS_PER_REQUEST
    ) {
      const batch = notificationIds.slice(
        index,
        index + MAX_MARK_READ_IDS_PER_REQUEST,
      );

      const response = await this.client.request<MarkNotificationsReadResponse>(
        'PATCH',
        '/api/notifications/read',
        { notificationIds: batch },
      );
      markedCount += response.markedCount;
    }

    return { success: true, markedCount };
  }

  // ============================================================================
  // BUDGET INVITES
  // ============================================================================

  /**
   * Get pending budget invites for the current user
   */
  async getPendingInvites(): Promise<PendingInvite[]> {
    const response = await this.client.request<{ invites: PendingInvite[] }>(
      'GET',
      '/api/invites',
    );
    return response.invites;
  }

  /**
   * Respond to a budget invite (accept or decline, optionally block user)
   *
   * @param inviteId - Budget access record ID (from notification data.inviteId)
   * @param action - 'accept' or 'decline'
   * @param blockUser - If true, also block the inviter when declining
   * @param notificationId - Notification ID to mark as actioned
   */
  async respondToInvite(
    inviteId: string,
    action: InviteAction,
    blockUser?: boolean,
    notificationId?: string,
  ): Promise<RespondToInviteResponse> {
    return this.client.request<RespondToInviteResponse>(
      'POST',
      `/api/invites/${inviteId}/respond`,
      { action, blockUser, notificationId },
    );
  }

  /**
   * Bulk respond to multiple budget invites (accept all or decline all)
   *
   * @param action - 'accept' or 'decline'
   * @param invites - Array of { inviteId, notificationId? }
   */
  async bulkRespondToInvites(
    action: InviteAction,
    invites: Array<{ inviteId: string; notificationId?: string }>,
  ): Promise<BulkRespondToInvitesResponse> {
    return this.client.request<BulkRespondToInvitesResponse>(
      'POST',
      '/api/invites/bulk-respond',
      { action, invites },
    );
  }

  // ============================================================================
  // BLOCKED USERS
  // ============================================================================

  /**
   * Get list of users blocked by the current user
   */
  async getBlockedUsers(): Promise<BlockedUser[]> {
    const response = await this.client.request<{ blockedUsers: BlockedUser[] }>(
      'GET',
      '/api/blocked-users',
    );
    return response.blockedUsers;
  }

  /**
   * Block a user
   */
  async blockUser(
    blockedUserId: string,
    reason?: BlockReason,
  ): Promise<BlockedUser> {
    const response = await this.client.request<BlockUserResponse>(
      'POST',
      '/api/blocked-users',
      { blockedUserId, reason },
    );
    return response.blockedUser;
  }

  /**
   * Unblock a user
   */
  async unblockUser(blockedUserId: string): Promise<void> {
    await this.client.request<{ success: boolean }>(
      'DELETE',
      `/api/blocked-users/${blockedUserId}`,
    );
  }

  // ============================================================================
  // FLAG BUDGET
  // ============================================================================

  /**
   * Flag a budget for policy violation
   * @param budgetId Budget ID to flag
   * @param reason Reason for flagging
   * @param comment Optional additional details
   * @param opts API call options (for correlation ID tracking)
   */
  async flagBudget(
    budgetId: string,
    reason: FlagReason,
    comment?: string,
    opts?: ApiCallOptions,
  ): Promise<FlagBudgetRecord> {
    const response = await this.client.request<{ flag: FlagBudgetRecord }>(
      'POST',
      `/api/budgets/${budgetId}/flag`,
      { reason, comment },
      { correlationId: opts?.correlationId },
    );
    return response.flag;
  }
}

/**
 * Singleton instance for convenience
 */
export const notificationApi = NotificationApiService.getInstance();
