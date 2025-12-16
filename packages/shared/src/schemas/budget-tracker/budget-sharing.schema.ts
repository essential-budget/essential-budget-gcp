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
  shared_by_user_id: z.string().uuid(), // Same as shared_with_user_id for budget creator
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

// ============================================================================
// PUBLIC BUDGET SCHEMAS
// ============================================================================

/**
 * Schema for validating budget ID parameter (must be UUID)
 * Used by all public budget endpoints
 */
export const BudgetIdParamSchema = z.object({
  budgetId: z.string().uuid('Invalid budget ID format'),
});

export type BudgetIdParam = z.infer<typeof BudgetIdParamSchema>;

/**
 * Schema for making a budget public
 * POST /api/budgets/:id/make-public
 */
export const MakePublicBudgetRequestSchema = z.object({
  // No body required - budget ID comes from URL param
});

export type MakePublicBudgetRequest = z.infer<typeof MakePublicBudgetRequestSchema>;

/**
 * Schema for make public response
 */
export const MakePublicBudgetResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  deletedShareCount: z.number().int().nonnegative(),
});

export type MakePublicBudgetResponse = z.infer<typeof MakePublicBudgetResponseSchema>;

/**
 * Schema for make private response
 */
export const MakePrivateBudgetResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export type MakePrivateBudgetResponse = z.infer<typeof MakePrivateBudgetResponseSchema>;

/**
 * Schema for add public budget response
 * POST /api/budgets/:id/add-public
 */
export const AddPublicBudgetResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  id: z.string().uuid(),
});

export type AddPublicBudgetResponse = z.infer<typeof AddPublicBudgetResponseSchema>;

/**
 * Schema for remove public budget response
 * DELETE /api/budgets/:id/remove-public
 */
export const RemovePublicBudgetResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export type RemovePublicBudgetResponse = z.infer<typeof RemovePublicBudgetResponseSchema>;

/**
 * Schema for has added public budget response
 * GET /api/budgets/:id/has-added
 */
export const HasAddedPublicBudgetResponseSchema = z.object({
  hasAdded: z.boolean(),
});

export type HasAddedPublicBudgetResponse = z.infer<typeof HasAddedPublicBudgetResponseSchema>;

/**
 * Schema for public budget details response
 * GET /api/budgets/:id/public
 * Extends Budget with owner information for display
 */
export const PublicBudgetDetailsSchema = z.object({
  id: z.string().uuid(),
  nm: z.string(), // Budget name
  cur: z.string(), // Currency code
  ai: z.boolean().optional(), // AI-generated flag
  int: z.boolean().optional(), // Integrated AI flag
  isPub: z.literal(true), // Must be public
  thmId: z.string().uuid().nullable().optional(), // Theme ID
  icnSetId: z.string().uuid().nullable().optional(), // Icon Set ID
  upd: z.string(), // Updated at timestamp
  // Owner/publisher information
  ownerUsername: z.string().nullable(), // Publisher's public username (null if not set)
  ownerDisplayName: z.string().nullable(), // Publisher's display name (null if not set)
  madePublicAt: z.string().nullable(), // When the budget was made public (ISO timestamp)
  isOwner: z.boolean().optional(), // True if the current user owns this budget (only set for authenticated requests)
});

export type PublicBudgetDetails = z.infer<typeof PublicBudgetDetailsSchema>;
