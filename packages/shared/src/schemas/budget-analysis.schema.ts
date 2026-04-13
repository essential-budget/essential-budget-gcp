/**
 * Budget Analysis Schema
 *
 * AI-powered analysis of actual spending vs budget.
 * Compares recent bank transactions against budget items to suggest:
 * - New recurring charges to add
 * - Amount changes on existing items
 * - Items that may no longer be active
 */

import { z } from 'zod';

export const AnalysisFrequencySchema = z.enum([
  'weekly',
  'biweekly',
  'semi_monthly',
  'monthly',
  'quarterly',
  'annually',
]);

export const AnalysisNewItemSchema = z.object({
  nm: z.string().min(1).max(50),
  bnk: z.string().max(100).optional(),
  act: z.string().min(1).max(50), // Account name
  amt: z.number().int(), // Cents
  freq: AnalysisFrequencySchema,
  trk: z.boolean().optional(),
  typ: z.enum(['I', 'E']),
  pld: z.string().max(100).optional(), // Plaid stream ID
  reason: z.string().max(200),
});

export const AnalysisUpdateSchema = z.object({
  itemId: z.string().uuid(),
  currentAmt: z.number().int(),
  suggestedAmt: z.number().int(),
  reason: z.string().max(200),
});

export const AnalysisRemovalSchema = z.object({
  itemId: z.string().uuid(),
  reason: z.string().max(200),
});

export const BudgetAnalysisResponseSchema = z.object({
  newItems: z.array(AnalysisNewItemSchema),
  updates: z.array(AnalysisUpdateSchema),
  removals: z.array(AnalysisRemovalSchema),
  summary: z.string().max(300),
});

export type AnalysisFrequency = z.infer<typeof AnalysisFrequencySchema>;
export type AnalysisNewItem = z.infer<typeof AnalysisNewItemSchema>;
export type AnalysisUpdate = z.infer<typeof AnalysisUpdateSchema>;
export type AnalysisRemoval = z.infer<typeof AnalysisRemovalSchema>;
export type BudgetAnalysisResponse = z.infer<typeof BudgetAnalysisResponseSchema>;
