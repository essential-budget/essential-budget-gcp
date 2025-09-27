import { z } from 'zod';

// Item event status enum
export const ItemEventStatusSchema = z.enum(['S', 'P', 'R', 'D']); // Scheduled, Paid, Resolved, Deleted

// Base history schema (for backups - no ID)
export const HistoryBaseSchema = z.object({
  budgetId: z.string(),
  itemId: z.string(),
  pos: z.number(),
  dueOn: z.date().or(z.string().transform(val => new Date(val))).optional(),
  amt: z.number().optional(),
  on: z.date().or(z.string().transform(val => new Date(val))), // occurred on
  sts: ItemEventStatusSchema,
  nm: z.string().optional(),
  des: z.string().optional(),
  act: z.string().optional(),
  cat: z.string().optional(),
  schAmt: z.number().optional(), // schedule amount
  chgId: z.string().optional(), // change ID if modified
  chgNm: z.string().optional(), // change name
  chgDes: z.string().optional(), // change description
  chgAmt: z.number().optional(), // change amount
  chgAct: z.string().optional(), // change account
  chgCat: z.string().optional(), // change category
  chgPdOn: z.date().or(z.string().transform(val => new Date(val))).optional(), // change paid on
  srch: z.string().optional(), // search terms
  tx: z.array(z.object({
    amount: z.number(),
    date: z.date().or(z.string().transform(val => new Date(val))),
    description: z.string().optional(),
  })).optional(), // transactions
});

// Runtime history schema (includes ID)
export const HistorySchema = HistoryBaseSchema.extend({
  id: z.string(),
});

// History query schema (for API)
export const HistoryQuerySchema = z.object({
  status: ItemEventStatusSchema.or(z.array(ItemEventStatusSchema)).optional(),
  searchText: z.string().optional(),
  startDate: z.date().or(z.string().transform(val => new Date(val))).optional(),
  endDate: z.date().or(z.string().transform(val => new Date(val))).optional(),
  limit: z.number().int().positive().max(100).optional(),
  offset: z.number().int().min(0).optional(),
  lastDoc: z.string().optional(),
});

// Create history entry schema (for API)
export const CreateHistoryEntrySchema = z.object({
  itemEvent: z.object({
    id: z.string(),
    pos: z.number(),
    dueOn: z.date().or(z.string().transform(val => new Date(val))).optional(),
    amt: z.number().optional(),
    schedule: z.object({
      amt: z.number().optional(),
    }).optional(),
    item: z.object({
      id: z.string(),
      nm: z.string().optional(),
      des: z.string().optional(),
      act: z.string().optional(),
      cat: z.string().optional(),
    }),
    change: z.object({
      id: z.string().optional(),
      nm: z.string().optional(),
      des: z.string().optional(),
      amt: z.number().optional(),
      act: z.string().optional(),
      cat: z.string().optional(),
      pdOn: z.date().or(z.string().transform(val => new Date(val))).optional(),
    }).optional(),
  }),
  status: z.enum(['R', 'D']), // Only Resolved or Deleted can be created
});

// Type exports
export type ItemEventStatus = z.infer<typeof ItemEventStatusSchema>;
export type HistoryBase = z.infer<typeof HistoryBaseSchema>;
export type History = z.infer<typeof HistorySchema>;
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;
export type CreateHistoryEntry = z.infer<typeof CreateHistoryEntrySchema>;