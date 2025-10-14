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
export const BudgetBaseSchema = z.object({
  // The user id
  usr: z.string(),
  // Name
  nm: nameSchema,
  // Currency code (3 uppercase letters)
  cur: currencyCodeSchema.default('USD'),
  // Sort order
  sort: sortOrderSchema,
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
  // Whether this budget is public (unlimited subscribers via opt-in)
  isPub: z.boolean().optional(),
});

// Runtime budget schema (includes ID)
export const BudgetSchema = BudgetBaseSchema.extend({
  id: z.string(),
});

// Budget creation schema (for API)
export const CreateBudgetSchema = z.object({
  nm: z.string().min(1, 'Budget name is required'),
  cur: currencyCodeSchema.optional().default('USD'),
  sort: z.number().optional(),
});

// Budget update schema (for API)
export const UpdateBudgetSchema = z.object({
  nm: z.string().min(1).optional(),
  cur: currencyCodeSchema.optional(),
  sort: z.number().optional(),
  ddt: z.string().optional(),
  ai: z.boolean().optional(),
  int: z.boolean().optional(),
  shrVis: z.boolean().optional(),
  isPub: z.boolean().optional(),
});

// Type exports
export type BudgetBase = z.infer<typeof BudgetBaseSchema>;
export type Budget = z.infer<typeof BudgetSchema>;
export type CreateBudget = z.infer<typeof CreateBudgetSchema>;
export type UpdateBudget = z.infer<typeof UpdateBudgetSchema>;
