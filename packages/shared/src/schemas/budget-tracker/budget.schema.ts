import { z } from 'zod';

// Base budget schema (for backups - no ID)
export const BudgetBaseSchema = z.object({
  nm: z.string().min(1, 'Budget name is required'),
  cur: z.string().regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters').optional().default('USD'),
  userId: z.string().optional(),
  sharedWith: z.array(z.object({
    userId: z.string(),
    permission: z.enum(['view', 'edit', 'admin']),
    addedAt: z.date().or(z.string().transform(val => new Date(val))),
  })).optional(),
  createdAt: z.date().or(z.string().transform(val => new Date(val))).optional(),
  updatedAt: z.date().or(z.string().transform(val => new Date(val))).optional(),
});

// Runtime budget schema (includes ID)
export const BudgetSchema = BudgetBaseSchema.extend({
  id: z.string(),
});

// Budget creation schema (for API)
export const CreateBudgetSchema = z.object({
  nm: z.string().min(1, 'Budget name is required'),
  curr: z.string().regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters').optional().default('USD'),
});

// Budget update schema (for API)
export const UpdateBudgetSchema = z.object({
  nm: z.string().min(1).optional(),
  curr: z.string().regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters').optional(),
});

// Budget share schema (for API)
export const ShareBudgetSchema = z.object({
  userId: z.string(),
  permission: z.enum(['view', 'edit', 'admin']),
});

// Type exports
export type BudgetBase = z.infer<typeof BudgetBaseSchema>;
export type Budget = z.infer<typeof BudgetSchema>;
export type CreateBudget = z.infer<typeof CreateBudgetSchema>;
export type UpdateBudget = z.infer<typeof UpdateBudgetSchema>;
export type ShareBudget = z.infer<typeof ShareBudgetSchema>;