import { z } from 'zod';

/**
 * Blocked User API Schemas
 *
 * These schemas validate API requests and responses for user blocking operations.
 * Blocked users cannot send budget invites to the user who blocked them.
 */

// ============================================================================
// BLOCK REASON
// ============================================================================

export const BlockReasonSchema = z.enum([
  'declined_invite',
  'flagged_budget',
  'manual',
]);

export type BlockReason = z.infer<typeof BlockReasonSchema>;

// ============================================================================
// REQUEST SCHEMAS
// ============================================================================

/**
 * Schema for blocking a user
 * POST /api/blocked-users
 */
export const BlockUserRequestSchema = z.object({
  blockedUserId: z.string().uuid(),
  reason: BlockReasonSchema.optional(),
});

export type BlockUserRequest = z.infer<typeof BlockUserRequestSchema>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a blocked user record
 */
export const BlockedUserSchema = z.object({
  id: z.string().uuid(),
  blockedUserId: z.string().uuid(),
  blockedUsername: z.string().nullable(),
  blockedEmail: z.string().email(),
  reason: BlockReasonSchema.nullable(),
  createdAt: z.string().datetime(),
});

export type BlockedUser = z.infer<typeof BlockedUserSchema>;

/**
 * Schema for block user response
 * POST /api/blocked-users response
 */
export const BlockUserResponseSchema = z.object({
  success: z.literal(true),
  blockedUser: BlockedUserSchema,
});

export type BlockUserResponse = z.infer<typeof BlockUserResponseSchema>;

/**
 * Schema for get blocked users response
 * GET /api/blocked-users response
 */
export const GetBlockedUsersResponseSchema = z.object({
  blockedUsers: z.array(BlockedUserSchema),
});

export type GetBlockedUsersResponse = z.infer<typeof GetBlockedUsersResponseSchema>;

/**
 * Schema for unblock user response
 * DELETE /api/blocked-users/:blockedUserId response
 */
export const UnblockUserResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export type UnblockUserResponse = z.infer<typeof UnblockUserResponseSchema>;
