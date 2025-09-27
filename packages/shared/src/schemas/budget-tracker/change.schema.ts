import { z } from 'zod';
import { ItemEventStatusSchema } from './history.schema';

// Base change schema (for backups - no ID, no budgetId)
export const ChangeBaseSchema = z.object({
  itemId: z.string(),
  pos: z.number(),
  nm: z.string().optional(),
  des: z.string().optional(),
  cat: z.string().optional(),
  act: z.string().optional(),
  sort: z.number().optional(),
  amt: z.number().optional(),
  sts: ItemEventStatusSchema.optional(),
  payOn: z.date().or(z.string().transform(val => new Date(val))).optional(),
  pdOn: z.date().or(z.string().transform(val => new Date(val))).optional(), // paid on
  inHist: z.boolean().default(false), // in history
  tx: z.array(z.object({
    amount: z.number(),
    date: z.date().or(z.string().transform(val => new Date(val))),
    description: z.string().optional(),
  })).optional(), // transactions
});

// Runtime change schema (includes ID and budgetId)
export const ChangeSchema = ChangeBaseSchema.extend({
  id: z.string(),
  budgetId: z.string(),
});

// Change creation/update schema (for API)
export const UpsertChangeSchema = ChangeBaseSchema.omit({ inHist: true, tx: true });

// Change update schema (for API)
export const UpdateChangeSchema = UpsertChangeSchema.partial().omit({ itemId: true, pos: true });

// Add transaction schema (for API)
export const AddTransactionSchema = z.object({
  amount: z.number(),
  date: z.date().or(z.string().transform(val => new Date(val))),
  description: z.string().optional(),
});

// Type exports
export type ChangeBase = z.infer<typeof ChangeBaseSchema>;
export type Change = z.infer<typeof ChangeSchema>;
export type UpsertChange = z.infer<typeof UpsertChangeSchema>;
export type UpdateChange = z.infer<typeof UpdateChangeSchema>;
export type AddTransaction = z.infer<typeof AddTransactionSchema>;