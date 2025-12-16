import { z } from 'zod';

/**
 * Flag Budget API Schemas
 *
 * These schemas validate API requests and responses for budget flagging operations.
 * Users can flag shared budgets that violate the terms of service.
 *
 * Flag reasons based on eb.app Terms of Service Section 9 (Acceptable Use):
 * - spam: Commercial misuse of shared budget
 * - harassment: Offensive names, categories, or items targeting users
 * - illegal_activity: Money laundering, fraud indicators
 * - impersonation: Budget owner pretending to be someone else
 * - malicious_content: Budget data designed to cause harm
 * - other: Requires comment explaining the issue
 */

// ============================================================================
// FLAG REASON
// ============================================================================

export const FlagReasonSchema = z.enum([
  'spam',
  'harassment',
  'illegal_activity',
  'impersonation',
  'malicious_content',
  'other',
]);

export type FlagReason = z.infer<typeof FlagReasonSchema>;

/**
 * Display labels for flag reasons (for UI)
 */
export const FlagReasonLabels: Record<FlagReason, string> = {
  spam: 'Spam or promotional content',
  harassment: 'Harassment or abuse',
  illegal_activity: 'Illegal financial activity',
  impersonation: 'Impersonation',
  malicious_content: 'Malicious or harmful content',
  other: 'Other',
};

// ============================================================================
// FLAG STATUS
// ============================================================================

export const FlagStatusSchema = z.enum([
  'pending',
  'reviewed',
  'action_taken',
  'dismissed',
]);

export type FlagStatus = z.infer<typeof FlagStatusSchema>;

// ============================================================================
// REQUEST SCHEMAS
// ============================================================================

/**
 * Schema for flagging a budget
 * POST /api/budgets/:budgetId/flag
 *
 * Comment is required when reason is 'other'
 */
export const FlagBudgetRequestSchema = z
  .object({
    reason: FlagReasonSchema,
    comment: z.string().max(1000).optional(),
  })
  .refine(
    (data) => data.reason !== 'other' || (data.comment && data.comment.trim().length > 0),
    {
      message: 'Comment is required when reason is "other"',
      path: ['comment'],
    }
  );

export type FlagBudgetRequest = z.infer<typeof FlagBudgetRequestSchema>;

// ============================================================================
// RESPONSE SCHEMAS
// ============================================================================

/**
 * Schema for a flag record
 */
export const FlagBudgetRecordSchema = z.object({
  id: z.string().uuid(),
  budgetId: z.string().uuid(),
  reason: FlagReasonSchema,
  comment: z.string().nullable(),
  status: FlagStatusSchema,
  createdAt: z.string().datetime(),
});

export type FlagBudgetRecord = z.infer<typeof FlagBudgetRecordSchema>;

/**
 * Schema for flag budget response
 * POST /api/budgets/:budgetId/flag response
 */
export const FlagBudgetResponseSchema = z.object({
  success: z.literal(true),
  flag: FlagBudgetRecordSchema,
  message: z.string(),
});

export type FlagBudgetResponse = z.infer<typeof FlagBudgetResponseSchema>;

/**
 * Schema for flag error response
 */
export const FlagBudgetErrorResponseSchema = z.object({
  error: z.string(),
  details: z.string().optional(),
});

export type FlagBudgetErrorResponse = z.infer<typeof FlagBudgetErrorResponseSchema>;
