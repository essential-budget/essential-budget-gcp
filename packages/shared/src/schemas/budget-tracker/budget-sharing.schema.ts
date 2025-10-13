import { z } from 'zod';

/**
 * Budget Sharing API Schemas
 *
 * These schemas validate API requests and responses for budget sharing operations.
 * They ensure type safety and data validation across frontend and backend.
 */

// Permission level enum
export const PermissionLevelSchema = z.enum(['view', 'edit', 'owner']);
export type PermissionLevel = z.infer<typeof PermissionLevelSchema>;

// ============================================================================
// REQUEST SCHEMAS
// ============================================================================

/**
 * Schema for sharing a budget with another user
 * POST /api/budgets/:id/share
 */
export const ShareBudgetRequestSchema = z.object({
  email: z.string().email('Valid email address is required'),
  permission: PermissionLevelSchema.default('view'),
});

export type ShareBudgetRequest = z.infer<typeof ShareBudgetRequestSchema>;

/**
 * Schema for updating share permission
 * PATCH /api/budgets/:id/share/:userId
 */
export const UpdateSharePermissionRequestSchema = z.object({
  permission: PermissionLevelSchema,
});

export type UpdateSharePermissionRequest = z.infer<typeof UpdateSharePermissionRequestSchema>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a single budget share record
 * Used in responses from share operations
 */
export const BudgetShareResponseSchema = z.object({
  id: z.string().uuid(),
  budget_id: z.string().uuid(),
  shared_by_user_id: z.string().uuid(),
  shared_with_email: z.string().email(),
  shared_with_user_id: z.string().uuid().nullable(),
  permission: PermissionLevelSchema,
  accepted_at: z.string().datetime().nullable(), // ISO string
  expires_at: z.string().datetime().nullable().optional(), // ISO string
  created_at: z.string().datetime(), // ISO string
  // Optional joined user data (for shared WITH user)
  user_email: z.string().email().optional(),
  user_name: z.string().optional(),
  // Optional joined user data (for shared BY user)
  shared_by_email: z.string().email().optional(),
  shared_by_name: z.string().optional(),
});

export type BudgetShareResponse = z.infer<typeof BudgetShareResponseSchema>;

/**
 * Schema for share budget response
 * POST /api/budgets/:id/share response
 */
export const ShareBudgetSuccessResponseSchema = z.object({
  success: z.literal(true),
  share: BudgetShareResponseSchema,
});

export type ShareBudgetSuccessResponse = z.infer<typeof ShareBudgetSuccessResponseSchema>;

/**
 * Schema for update share permission response
 * PATCH /api/budgets/:id/share/:userId response
 */
export const UpdateSharePermissionResponseSchema = z.object({
  success: z.literal(true),
  share: BudgetShareResponseSchema,
});

export type UpdateSharePermissionResponse = z.infer<typeof UpdateSharePermissionResponseSchema>;

/**
 * Schema for revoke share response
 * DELETE /api/budgets/:id/share/:userId response
 */
export const RevokeShareResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export type RevokeShareResponse = z.infer<typeof RevokeShareResponseSchema>;

/**
 * Schema for get budget shares response
 * GET /api/budgets/:id/shares response
 */
export const GetBudgetSharesResponseSchema = z.array(BudgetShareResponseSchema);

export type GetBudgetSharesResponse = z.infer<typeof GetBudgetSharesResponseSchema>;

// ============================================================================
// ERROR RESPONSE SCHEMA
// ============================================================================

/**
 * Schema for sharing error responses
 */
export const ShareErrorResponseSchema = z.object({
  error: z.string(),
  details: z.string().optional(),
});

export type ShareErrorResponse = z.infer<typeof ShareErrorResponseSchema>;
