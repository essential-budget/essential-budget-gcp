import { z } from 'zod';

// Base account schema (for backups - no ID, no bgt)
export const AccountBaseSchema = z.object({
  nm: z.string().min(1, 'Account name is required'),
  des: z.string().optional(),
  bal: z.number().default(0),
  sort: z.number().default(0),
  on: z.boolean().default(true),
  tp: z.enum(['checking', 'savings', 'credit', 'loan', 'investment', 'other']).default('checking'),
  int: z.number().optional(),
  cLim: z.number().optional(),
  due: z.number().min(1).max(31).optional(),
});

// Runtime account schema (includes ID and bgt)
export const AccountSchema = AccountBaseSchema.extend({
  id: z.string(),
  bgt: z.string(), // budget ID
});

// Account creation schema (for API)
export const CreateAccountSchema = AccountBaseSchema;

// Account update schema (for API)
export const UpdateAccountSchema = AccountBaseSchema.partial();

// Balance update schema (for API)
export const UpdateBalanceSchema = z.object({
  bal: z.number(),
});

// Type exports
export type AccountBase = z.infer<typeof AccountBaseSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type CreateAccount = z.infer<typeof CreateAccountSchema>;
export type UpdateAccount = z.infer<typeof UpdateAccountSchema>;
export type UpdateBalance = z.infer<typeof UpdateBalanceSchema>;