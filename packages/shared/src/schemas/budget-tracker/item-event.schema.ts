import { z } from 'zod';
import { ItemEventStatusSchema } from './history.schema';

/**
 * ItemEvent Schema - Matches ItemEvent and ItemEventHeader interfaces from budget-tracker.ts
 * These are runtime-calculated events, not persisted to database
 */

// ItemEventHeader schema
export const ItemEventHeaderSchema = z.object({
  header: z.literal(true),
  id: z.string(),
  nm: z.string(), // Header title (e.g., "Week of Jan 1")
  inc: z.number(), // Income total
  exp: z.number(), // Expenses total
  diff: z.number(), // Difference between income and expenses
  payOn: z.date().or(z.string().transform(val => new Date(val))), // exists only to support logic for reordering events
});

/** An item occurrence is calculated on the fly, not stored. */
export const ItemEventSchema = z.object({
  header: z.literal(false),
  id: z.string(),
  index: z.number(),
  // The schedule that generated this event (UUID, required)
  schId: z.uuid(),
  // The schedule-local position of this event instance
  pos: z.number(),
  nm: z.string(),
  displayName: z.string(),
  des: z.string().optional(),
  // Sorts items on the same dueOn date
  sort: z.number(),
  amt: z.number(),
  // S=Scheduled; P=Paid; R=Resolved; D=Deleted
  sts: ItemEventStatusSchema,
  stsFormatted: z.string().optional(),
  dueOn: z.date().or(z.string().transform(val => new Date(val))),
  // If there was a change to this event, this would be set with the change's payOn
  // otherwise, it is the same as dueOn
  payOn: z.date().or(z.string().transform(val => new Date(val))),
  // The difference between dueOn and payOn in days
  adj: z.number(),
  // Paid date
  pdOn: z.date().or(z.string().transform(val => new Date(val))).optional(),
  // Running total of balances per account
  totals: z.array(z.object({
    id: z.string(),
    nm: z.string(),
    bal: z.number(),
  })),
  // The item that the event was generated from.
  // Access the account and category through item.
  item: z.any(), // Item type (circular dependency)
  // The item's schedule that the event generated from.
  schedule: z.any(), // Schedule type (circular dependency)
  // The persistent change object for this generated event
  // which stores any attributes modified by the user that
  // override the default generated attributes.
  change: z.any().optional(), // ItemEventChange type (circular dependency)
  // Period start and end dates for tracking items (trk=true)
  // These define the date range that transactions should fall within
  periodStart: z.string().optional(), // ISO date string (YYYY-MM-DD)
  periodEnd: z.string().optional(), // ISO date string (YYYY-MM-DD)
  // True if this event was created from a history record (via chartDataMerger)
  // History-derived events should open HistoryViewModal instead of ItemEventEditModal
  fromHistory: z.boolean().optional(),
  // The database UUID of the history record - used to open HistoryViewModal
  historyId: z.string().optional(),
});

// GridItemEvent is a union of ItemEvent and ItemEventHeader
export const GridItemEventSchema = z.union([ItemEventSchema, ItemEventHeaderSchema]);

// Type exports
export type ItemEventHeader = z.infer<typeof ItemEventHeaderSchema>;
export type ItemEvent = z.infer<typeof ItemEventSchema>;
export type GridItemEvent = z.infer<typeof GridItemEventSchema>;
