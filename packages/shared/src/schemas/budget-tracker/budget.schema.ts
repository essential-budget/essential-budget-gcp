import { z } from 'zod';
import {
  nameSchema,
  sortOrderSchema,
  currencyCodeSchema,
} from '../validation-helpers';

/**
 * Budget Schema - Matches Budget interface from budget-tracker.ts
 */

// Base budget schema (for backups - no ID)
// NOTE: budgets.user_id removed - ownership is now in budget_access table
export const BudgetBaseSchema = z.object({
  // Name
  nm: nameSchema,
  // Currency code (3 uppercase letters)
  cur: currencyCodeSchema.default('USD'),
  // Sort order (optional - only present when fetching user's budget list)
  sort: sortOrderSchema.optional(),
  // Date it was soft deleted
  ddt: z.string().optional(),
  // AI-generated budget indicator (exists for both copy prompt and integrated AI)
  ai: z.boolean().optional(),
  // Integrated AI indicator (only exists for integrated AI, not copy prompt)
  int: z.boolean().optional(),
  // Share count (number of users budget is shared with - for direct sharing only)
  shrCnt: z.number().optional(),
  // User's permission level for this budget
  perm: z.enum(['owner', 'edit', 'view']).optional(),
  // Whether full sharing details are visible to all shared users (default: false)
  shrVis: z.boolean().optional(),
  // Access type: 1 = Private, 2 = Shared, 3 = Public
  acc: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  // Premium restricted - true when budget is shared but no owner has premium
  // Budget becomes read-only for all users until an owner upgrades
  premRst: z.boolean().optional(),
  // Plaid data present - true when budget contains Plaid-imported data
  // Budgets with Plaid data cannot be made public due to legal restrictions
  plaid: z.boolean().optional(),
  // Theme ID (optional - reference to user_themes table, null = use default)
  thmId: z.uuid().nullable().optional(),
  // Theme name (denormalized for display without extra API call)
  thmNm: z.string().optional(),
  // Icon Set ID (optional - reference to user_icon_sets table, null = use default)
  icnSetId: z.uuid().nullable().optional(),
  // Icon Set name (denormalized for display without extra API call)
  icnSetNm: z.string().optional(),
  // Name of the user who shared this budget (for visual disambiguation)
  sharedBy: z.string().optional(),
  // Receipts-first workflow mode (plan 2026-08-06 D2): set at creation by the
  // receipt-first entry points, never flipped afterwards. Drives the
  // receipts-first tab order and journey surfaces. Omitted (false) for
  // classic budgets.
  receiptsFirst: z.boolean().optional(),
});

// Runtime budget schema (includes ID and timestamp)
export const BudgetSchema = BudgetBaseSchema.extend({
  id: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
  // Version number for optimistic locking (increments on each update)
  ver: z.number().int().positive().optional(),
});

// Budget creation schema (for API)
// Note: sort order is managed separately in user_budget_sort table
// Note: Currency is restricted to USD for legal compliance until restrictions are lifted
export const CreateBudgetSchema = z.object({
  nm: z.string().min(1, 'Budget name is required'),
  cur: z.literal('USD').optional().default('USD'),
  thmId: BudgetBaseSchema.shape.thmId,
  icnSetId: BudgetBaseSchema.shape.icnSetId,
  // Receipts-first container (D2/D5): only the receipt-first entry points set
  // this, at creation. UpdateBudgetSchema deliberately excludes it, so the
  // flag can never be flipped through the update path.
  receiptsFirst: z.boolean().optional(),
});

// Budget update schema (for API)
// Note: sort order is managed separately via PATCH /api/budgets/:id/my-sort
// Note: Currency is restricted to USD for legal compliance until restrictions are lifted
// Note: Access level changes should use dedicated endpoints for proper confirmation handling
export const UpdateBudgetSchema = BudgetBaseSchema.pick({
  ddt: true,
  ai: true,
  int: true,
  shrVis: true,
  thmId: true,
  icnSetId: true,
}).extend({
  nm: z.string().min(1).optional(),
  cur: z.literal('USD').optional(),
  // Version for optimistic locking - if provided, update fails if version doesn't match
  ver: z.number().int().positive().optional(),
});

// Access type constants for use in code
export const ACCESS_TYPE = {
  PRIVATE: 1,
  SHARED: 2,
  PUBLIC: 3,
} as const;

export type AccessType = (typeof ACCESS_TYPE)[keyof typeof ACCESS_TYPE];

// Type exports
export type BudgetBase = z.infer<typeof BudgetBaseSchema>;
export type Budget = z.infer<typeof BudgetSchema>;
export type CreateBudget = z.infer<typeof CreateBudgetSchema>;
export type UpdateBudget = z.infer<typeof UpdateBudgetSchema>;
