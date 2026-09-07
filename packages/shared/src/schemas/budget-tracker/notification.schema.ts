import { z } from 'zod';

/**
 * Notification API Schemas
 *
 * These schemas validate API requests and responses for notification operations.
 * Notifications inform users of events like budget invites, updates, and access changes.
 */

// ============================================================================
// NOTIFICATION TYPES
// ============================================================================

export const NotificationTypeSchema = z.enum([
  'budget_invite',
  'budget_updated',
  'access_changed',
  'access_revoked',
  'budget_deleted',
  'user_left', // User voluntarily left a shared budget
  'owner_demoted', // Owner demoted to editor due to premium expiration
  'theme_published',
  'icon_set_published',
  'system',
  'app_update', // Client-side only: new app version available
  'plaid_reauth_required', // Bank connection needs re-authentication
  'plaid_consent_expiring', // Bank connection consent expiring soon
  'plaid_connection_restored', // Bank connection self-healed (LOGIN_REPAIRED)
  'plaid_removal_scheduled', // Premium lapsed: bank connections due for removal
  'bill_due_digest', // Daily digest of bills due in the user's lead window
  'receipt_price_low', // A scanned product hit the lowest price the user has seen
  'receipt_recap_annual', // Year in Receipts is ready (January announcement)
  'account_removal_notice', // 12 months of inactivity: account scheduled for removal unless the user signs in
  'support_reply', // A staff member replied publicly on one of the user's support tickets (support modal A2)
]);

export type NotificationType = z.infer<typeof NotificationTypeSchema>;

// ============================================================================
// NOTIFICATION DATA SCHEMAS (type-specific payloads)
// ============================================================================

export const BudgetInviteDataSchema = z.object({
  inviteId: z.uuid(), // budget_access record ID for responding to invite
  budgetId: z.uuid(),
  budgetName: z.string(),
  inviterUserId: z.uuid(),
  inviterUsername: z.string(),
  permission: z.enum(['view', 'edit', 'owner']),
});

export type BudgetInviteData = z.infer<typeof BudgetInviteDataSchema>;

export const BudgetUpdatedDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string(),
  editorUserId: z.uuid(),
  editorUsername: z.string(),
});

export type BudgetUpdatedData = z.infer<typeof BudgetUpdatedDataSchema>;

export const AccessChangedDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string(),
  oldPermission: z.enum(['view', 'edit', 'owner']).optional(),
  newPermission: z.enum(['view', 'edit', 'owner']),
  changedByUsername: z.string(),
});

export type AccessChangedData = z.infer<typeof AccessChangedDataSchema>;

export const AccessRevokedDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string(),
  revokedByUsername: z.string(),
});

export type AccessRevokedData = z.infer<typeof AccessRevokedDataSchema>;

export const BudgetDeletedDataSchema = z.object({
  budgetName: z.string(),
  deletedByUsername: z.string(),
});

export type BudgetDeletedData = z.infer<typeof BudgetDeletedDataSchema>;

export const UserLeftDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string(),
  leftByUserId: z.uuid(),
  leftByUsername: z.string(),
});

export type UserLeftData = z.infer<typeof UserLeftDataSchema>;

export const OwnerDemotedDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string(),
  reason: z.enum(['premium_expired']),
  newPermission: z.enum(['view', 'edit']),
});

export type OwnerDemotedData = z.infer<typeof OwnerDemotedDataSchema>;

export const ThemePublishedDataSchema = z.object({
  themeId: z.uuid(),
  themeName: z.string(),
  publisherUserId: z.uuid(),
  publisherUsername: z.string(),
});

export type ThemePublishedData = z.infer<typeof ThemePublishedDataSchema>;

export const IconSetPublishedDataSchema = z.object({
  iconSetId: z.uuid(),
  iconSetName: z.string(),
  publisherUserId: z.uuid(),
  publisherUsername: z.string(),
});

export type IconSetPublishedData = z.infer<typeof IconSetPublishedDataSchema>;

export const SystemNotificationDataSchema = z.object({
  title: z.string(),
  message: z.string(),
  actionUrl: z.string().url().optional(),
});

export type SystemNotificationData = z.infer<
  typeof SystemNotificationDataSchema
>;

export const AppUpdateDataSchema = z.object({
  currentVersion: z.string(),
  newVersion: z.string(),
});

export type AppUpdateData = z.infer<typeof AppUpdateDataSchema>;

export const PlaidReauthRequiredDataSchema = z.object({
  itemId: z.uuid(),
  institutionName: z.string(),
  /**
   * `login_required` is recoverable by signing in again.
   * `permission_revoked` means the user withdrew access, so the advice is to
   * re-grant it at the bank.
   * `connection_ended` covers the rest of the terminal states (the bank
   * locked the item, Plaid dropped support, no eligible accounts remain).
   * They are NOT revocations, and telling those users to re-grant permission
   * at their bank sends them looking for a setting that is not there.
   */
  reason: z.enum(['login_required', 'permission_revoked', 'connection_ended']),
});

export type PlaidReauthRequiredData = z.infer<
  typeof PlaidReauthRequiredDataSchema
>;

export const PlaidConsentExpiringDataSchema = z.object({
  itemId: z.uuid(),
  institutionName: z.string(),
  expirationDate: z.string().datetime().optional(),
});

export type PlaidConsentExpiringData = z.infer<
  typeof PlaidConsentExpiringDataSchema
>;

/**
 * Premium has lapsed and the paused bank connections are scheduled to be
 * removed, because Plaid bills per connected item whether or not it is usable.
 */
export const PlaidRemovalScheduledDataSchema = z.object({
  /** How many connections will be removed. */
  connectionCount: z.number().int().positive(),
});

export type PlaidRemovalScheduledData = z.infer<
  typeof PlaidRemovalScheduledDataSchema
>;

/**
 * The account has not signed in for the inactivity window and is scheduled
 * for removal after the notice period, unless the user signs in first
 * (signing in rescinds the notice).
 */
export const AccountRemovalNoticeDataSchema = z.object({
  /** Days between this notice and the earliest possible removal. */
  graceDays: z.number().int().positive(),
});

export type AccountRemovalNoticeData = z.infer<
  typeof AccountRemovalNoticeDataSchema
>;

export const PlaidConnectionRestoredDataSchema = z.object({
  itemId: z.uuid(),
  institutionName: z.string(),
});

export type PlaidConnectionRestoredData = z.infer<
  typeof PlaidConnectionRestoredDataSchema
>;

/**
 * One digest row per user per local day (idempotency on digestDate via a
 * partial unique index, migration 068). The per-bill breakdown renders as
 * an expandable list on the notifications page; amounts are in cents.
 */
export const BillDueDigestDataSchema = z.object({
  digestDate: z.string(), // YYYY-MM-DD in the user's timezone; idempotency key
  leadDays: z.number().int(),
  totalAmount: z.number(), // cents
  bills: z
    .array(
      z.object({
        budgetId: z.uuid(),
        budgetName: z.string(),
        itemId: z.uuid(),
        itemName: z.string(),
        amount: z.number(), // cents
        dueDate: z.string(), // YYYY-MM-DD
      }),
    )
    .max(50),
});

export type BillDueDigestData = z.infer<typeof BillDueDigestDataSchema>;

/**
 * "Milk just hit the lowest price you've seen" (receipt Plan 2, 2.0c). Created
 * from the parse worker when a freshly scanned product beats its historical
 * minimum on the budget; rate-limited to ~2 receipt pushes per user per month.
 */
export const ReceiptPriceLowDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string().optional(),
  product: z.string(), // product_canonical
  productName: z.string(), // display name
  priceCents: z.number().int(),
  currency: z.string().length(3),
  store: z.string().optional(),
});

export type ReceiptPriceLowData = z.infer<typeof ReceiptPriceLowDataSchema>;

/**
 * "Your Year in Receipts is ready" (receipt Plan 2, 2.0c, decision 5). Created
 * by the January announcement cron; `year` is the per-user idempotency key.
 */
export const ReceiptRecapAnnualDataSchema = z.object({
  budgetId: z.uuid(),
  budgetName: z.string().optional(),
  year: z.string(), // 'YYYY'
  receiptsScanned: z.number().int().optional(),
});

export type ReceiptRecapAnnualData = z.infer<
  typeof ReceiptRecapAnnualDataSchema
>;

/**
 * "Support replied" (support modal A2, R3): a staff member's PUBLIC reply on
 * one of the user's tickets. Created by the staff router after the reply's
 * transaction commits; an internal note creates nothing. The row is the deep
 * link's whole payload: the thread itself is read through `/api/support`.
 */
export const SupportReplyDataSchema = z.object({
  ticketId: z.uuid(),
});

export type SupportReplyData = z.infer<typeof SupportReplyDataSchema>;

// ============================================================================
// RESPONSE ACTION SCHEMA
// ============================================================================

/**
 * Schema for the action taken on an actionable notification
 * Used to show specific response text (e.g., "Declined & blocked user")
 */
export const NotificationResponseActionSchema = z.enum([
  'accepted',
  'declined',
  'declined_blocked',
]);

export type NotificationResponseAction = z.infer<
  typeof NotificationResponseActionSchema
>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a single notification record
 */
export const NotificationSchema = z.object({
  id: z.uuid(),
  type: NotificationTypeSchema,
  data: z.record(z.string(), z.unknown()),
  readAt: z.string().datetime().nullable(),
  actionedAt: z.string().datetime().nullable(),
  responseAction: NotificationResponseActionSchema.nullable(),
  createdAt: z.string().datetime(),
});

export type Notification = z.infer<typeof NotificationSchema>;

/**
 * Schema for notification list response
 * GET /api/notifications
 */
export const NotificationListResponseSchema = z.object({
  notifications: z.array(NotificationSchema),
  unreadCount: z.number().int().min(0),
});

export type NotificationListResponse = z.infer<
  typeof NotificationListResponseSchema
>;

/**
 * Schema for unread count response
 * GET /api/notifications/unread-count
 */
export const UnreadCountResponseSchema = z.object({
  count: z.number().int().min(0),
});

export type UnreadCountResponse = z.infer<typeof UnreadCountResponseSchema>;

// ============================================================================
// REQUEST SCHEMAS
// ============================================================================

/**
 * Schema for marking notifications as read
 * PATCH /api/notifications/read
 */
export const MarkNotificationsReadRequestSchema = z.object({
  notificationIds: z.array(z.uuid()).min(1).max(100),
});

export type MarkNotificationsReadRequest = z.infer<
  typeof MarkNotificationsReadRequestSchema
>;

/**
 * Schema for mark read response
 */
export const MarkNotificationsReadResponseSchema = z.object({
  success: z.literal(true),
  markedCount: z.number().int().min(0),
});

export type MarkNotificationsReadResponse = z.infer<
  typeof MarkNotificationsReadResponseSchema
>;

/**
 * Schema for registering a new app version (CI/CD endpoint)
 * POST /api/notifications/register-version
 */
export const RegisterAppVersionRequestSchema = z.object({
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/, 'Version must be semantic (e.g., 1.2.3)'),
  releaseNotes: z.string().max(5000).optional(),
});

export type RegisterAppVersionRequest = z.infer<
  typeof RegisterAppVersionRequestSchema
>;

// ============================================================================
// SSE EVENT SCHEMA
// ============================================================================

/**
 * Schema for notification SSE event payload
 */
export const NotificationSSEEventSchema = z.object({
  type: z.literal('notification'),
  payload: NotificationSchema,
});

export type NotificationSSEEvent = z.infer<typeof NotificationSSEEventSchema>;
