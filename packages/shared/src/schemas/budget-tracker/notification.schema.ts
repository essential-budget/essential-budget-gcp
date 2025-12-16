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
  'theme_published',
  'icon_set_published',
  'system',
]);

export type NotificationType = z.infer<typeof NotificationTypeSchema>;

// ============================================================================
// NOTIFICATION DATA SCHEMAS (type-specific payloads)
// ============================================================================

export const BudgetInviteDataSchema = z.object({
  inviteId: z.string().uuid(), // budget_access record ID for responding to invite
  budgetId: z.string().uuid(),
  budgetName: z.string(),
  inviterUserId: z.string().uuid(),
  inviterUsername: z.string(),
  permission: z.enum(['view', 'edit', 'owner']),
});

export type BudgetInviteData = z.infer<typeof BudgetInviteDataSchema>;

export const BudgetUpdatedDataSchema = z.object({
  budgetId: z.string().uuid(),
  budgetName: z.string(),
  editorUserId: z.string().uuid(),
  editorUsername: z.string(),
});

export type BudgetUpdatedData = z.infer<typeof BudgetUpdatedDataSchema>;

export const AccessChangedDataSchema = z.object({
  budgetId: z.string().uuid(),
  budgetName: z.string(),
  oldPermission: z.enum(['view', 'edit', 'owner']).optional(),
  newPermission: z.enum(['view', 'edit', 'owner']),
  changedByUsername: z.string(),
});

export type AccessChangedData = z.infer<typeof AccessChangedDataSchema>;

export const AccessRevokedDataSchema = z.object({
  budgetId: z.string().uuid(),
  budgetName: z.string(),
  revokedByUsername: z.string(),
});

export type AccessRevokedData = z.infer<typeof AccessRevokedDataSchema>;

export const BudgetDeletedDataSchema = z.object({
  budgetName: z.string(),
  deletedByUsername: z.string(),
});

export type BudgetDeletedData = z.infer<typeof BudgetDeletedDataSchema>;

export const ThemePublishedDataSchema = z.object({
  themeId: z.string().uuid(),
  themeName: z.string(),
  publisherUserId: z.string().uuid(),
  publisherUsername: z.string(),
});

export type ThemePublishedData = z.infer<typeof ThemePublishedDataSchema>;

export const IconSetPublishedDataSchema = z.object({
  iconSetId: z.string().uuid(),
  iconSetName: z.string(),
  publisherUserId: z.string().uuid(),
  publisherUsername: z.string(),
});

export type IconSetPublishedData = z.infer<typeof IconSetPublishedDataSchema>;

export const SystemNotificationDataSchema = z.object({
  title: z.string(),
  message: z.string(),
  actionUrl: z.string().url().optional(),
});

export type SystemNotificationData = z.infer<typeof SystemNotificationDataSchema>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a single notification record
 */
export const NotificationSchema = z.object({
  id: z.string().uuid(),
  type: NotificationTypeSchema,
  data: z.record(z.string(), z.unknown()),
  readAt: z.string().datetime().nullable(),
  actionedAt: z.string().datetime().nullable(),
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

export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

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
  notificationIds: z.array(z.string().uuid()).min(1).max(100),
});

export type MarkNotificationsReadRequest = z.infer<typeof MarkNotificationsReadRequestSchema>;

/**
 * Schema for mark read response
 */
export const MarkNotificationsReadResponseSchema = z.object({
  success: z.literal(true),
  markedCount: z.number().int().min(0),
});

export type MarkNotificationsReadResponse = z.infer<typeof MarkNotificationsReadResponseSchema>;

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
