import { z } from 'zod';
import { PermissionLevelSchema } from './budget-sharing.schema';

/**
 * Budget Invite API Schemas
 *
 * These schemas validate API requests and responses for budget invite operations.
 * Users can accept, decline, or block when responding to budget invites.
 */

// ============================================================================
// INVITE ACTION
// ============================================================================

export const InviteActionSchema = z.enum(['accept', 'decline']);

export type InviteAction = z.infer<typeof InviteActionSchema>;

// ============================================================================
// REQUEST SCHEMAS
// ============================================================================

/**
 * Schema for responding to a budget invite
 * POST /api/invites/:inviteId/respond
 */
export const RespondToInviteRequestSchema = z.object({
  action: InviteActionSchema,
  blockUser: z.boolean().optional().default(false),
  notificationId: z.string().uuid().optional(), // ID of the notification to mark as actioned
});

export type RespondToInviteRequest = z.infer<typeof RespondToInviteRequestSchema>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a pending invite record
 */
export const PendingInviteSchema = z.object({
  inviteId: z.string().uuid(),
  budgetId: z.string().uuid(),
  budgetName: z.string(),
  inviterUserId: z.string().uuid(),
  inviterUsername: z.string(),
  inviterEmail: z.string().email(),
  permission: PermissionLevelSchema,
  createdAt: z.string().datetime(),
});

export type PendingInvite = z.infer<typeof PendingInviteSchema>;

/**
 * Schema for get pending invites response
 * GET /api/invites response
 */
export const GetPendingInvitesResponseSchema = z.object({
  invites: z.array(PendingInviteSchema),
});

export type GetPendingInvitesResponse = z.infer<typeof GetPendingInvitesResponseSchema>;

/**
 * Schema for respond to invite response
 * POST /api/invites/:inviteId/respond response
 */
export const RespondToInviteResponseSchema = z.object({
  success: z.literal(true),
  action: InviteActionSchema,
  budgetId: z.string().uuid().optional(), // Present when accepted
  message: z.string(),
});

export type RespondToInviteResponse = z.infer<typeof RespondToInviteResponseSchema>;

/**
 * Schema for invite error response
 */
export const InviteErrorResponseSchema = z.object({
  error: z.string(),
  details: z.string().optional(),
});

export type InviteErrorResponse = z.infer<typeof InviteErrorResponseSchema>;

// ============================================================================
// BULK RESPOND SCHEMAS
// ============================================================================

/**
 * Schema for bulk responding to multiple invites
 * POST /api/invites/bulk-respond
 */
export const BulkRespondToInvitesRequestSchema = z.object({
  action: InviteActionSchema,
  invites: z.array(z.object({
    inviteId: z.string().uuid(),
    notificationId: z.string().uuid().optional(),
  })).min(1).max(50),
});

export type BulkRespondToInvitesRequest = z.infer<typeof BulkRespondToInvitesRequestSchema>;

/**
 * Schema for bulk respond response
 */
export const BulkRespondToInvitesResponseSchema = z.object({
  success: z.literal(true),
  action: InviteActionSchema,
  succeeded: z.number().int().min(0),
  failed: z.number().int().min(0),
  errors: z.array(z.string()),
});

export type BulkRespondToInvitesResponse = z.infer<typeof BulkRespondToInvitesResponseSchema>;
