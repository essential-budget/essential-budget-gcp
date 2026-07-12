import { z } from 'zod';
import { FlowEventSchema } from './flow-event.schema';

/**
 * Dashboard Schema - Matches dashboard-related interfaces from budget-tracker.ts
 */

// CategoryTotal schema
export const CategoryTotalSchema = z.object({
  category: z.string(),
  total: z.number(),
});

// DashboardScope enum
export const DashboardScopeSchema = z
  .enum(['0', '1', '2'])
  .transform((val) => parseInt(val));

// DashboardRange schema
export const DashboardRangeSchema = z.object({
  title: z.string(),
  fromDate: z.date().or(z.string().transform((val) => new Date(val))),
  toDate: z.date().or(z.string().transform((val) => new Date(val))),
  isCurrent: z.boolean(),
});

// DashboardData schema
export const DashboardDataSchema = z.object({
  //drop-down of each
  //week if scope = Week
  //month if scope == Month
  //etc.
  ranges: z.array(DashboardRangeSchema),
  income: z.number(),
  expenses: z.number(),
  difference: z.number(),
  totalBalance: z.number(),
  remaining: z.number(),
  categoryTotals: z.array(CategoryTotalSchema),
  flowEvents: z.array(FlowEventSchema),
});

// Type exports
export type CategoryTotal = z.infer<typeof CategoryTotalSchema>;
export type DashboardRange = z.infer<typeof DashboardRangeSchema>;
export type DashboardData = z.infer<typeof DashboardDataSchema>;
