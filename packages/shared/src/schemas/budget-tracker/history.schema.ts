import { z } from 'zod';

/**
 * HistoryItem Schema - Matches HistoryItem interface from budget-tracker.ts
 */

// Flow event status enum
export const FlowEventStatusSchema = z.enum(['S', 'P', 'R', 'D']); // Scheduled, Paid, Resolved, Deleted

// Base history schema (for backups - no ID)
export const HistoryItemBaseSchema = z.object({
  sts: FlowEventStatusSchema,
  dt: z.date().or(z.string().transform((val) => new Date(val))),
  // cre: created_at / resolution timestamp (when event was resolved)
  // Used by year cache to determine which year an item belongs to
  // Optional for backward compatibility with existing records
  cre: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // flow
  bgtId: z.string().optional(),
  // Wire key renamed `itmId` -> `flowId` in slice 6.1 with the DB column it
  // mirrors (history.flow_id). Nullable: SET NULL when the flow is deleted.
  flowId: z.string().optional(),
  schId: z.string().optional(), // Schedule ID (optional for backward compatibility with existing records)
  pos: z.number(),
  due: z.date().or(z.string().transform((val) => new Date(val))),
  // payOn: Effective/displayed date (user-adjusted via change record, or same as due if not moved)
  // Charts use this to show resolved items on the same date where they appeared on the planner
  payOn: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // item's or change's data
  nm: z.string(),
  des: z.string().optional(),
  amt: z.number(), // Actual amount (from transactions for tracked items, or user-modified/original for non-tracked)
  pd: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // Original budgeted amount (from schedule, stored for all items)
  bgtAmt: z.number().optional(),
  // Transaction tracking flag (denormalized from item for chart display)
  trk: z.boolean().optional(),
  // account
  actId: z.string().optional(),
  actNm: z.string().optional(),
  // category
  catId: z.string(),
  catTyp: z.string(),
  catNm: z.string(),
  // Entity hashes for undo validation (optional for backward compatibility)
  schHash: z.string().optional(), // Hash of schedule timing at resolution time (per-schedule, not item-wide)
  actHash: z.string().optional(), // Hash of account at resolution time
  catHash: z.string().optional(), // Hash of category at resolution time
  // Stored change record for undo restoration (optional)
  chg: z.any().optional(), // Change record if one existed at resolution time (FlowEventChange type)
  // Transaction hash if this resolution was from transaction matching
  // Used for audit trail and undo operations
  txHsh: z.string().optional(),
  // Icon name copied from the Category at resolution time
  icn: z.string().optional(),

  // Palette-based color fields (for dynamic theme colors)
  // palIdx: Index into theme's palette array (for expense/transfer categories)
  palIdx: z.number().int().min(0).optional(),
  // catPar: Parent category ID if this was a subcategory (for color lightening)
  // Derive isSubcategory from: catPar !== undefined
  // Derive isIncome from: catTyp === 'I'
  catPar: z.string().optional(),

  // Legacy color field (deprecated - kept for backward compatibility with old records)
  // @deprecated Use palIdx + catTyp + catPar instead for dynamic theme colors
  clr: z.string().optional(),
});

// Runtime history schema (includes ID and timestamp)
export const HistoryItemSchema = HistoryItemBaseSchema.extend({
  id: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
});

// History query schema (for API)
export const HistoryQuerySchema = z.object({
  status: FlowEventStatusSchema.or(z.array(FlowEventStatusSchema)).optional(),
  searchText: z.string().optional(),
  startDate: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  endDate: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  lastDoc: z.string().optional(),
});

// Create history entry schema (for API)
// Request key renamed `itemEvent` -> `flowEvent` in slice 5.1 (a legacy
// `itemEvent`-keyed body 400s, matching the resolve-event treatment). The
// NESTED `item` sub-object mirrors the shared FlowEvent type's `item` field
// (not renamed by the wire slices; see run-state boundary notes).
export const CreateHistoryEntrySchema = z.object({
  flowEvent: z.object({
    id: z.string(),
    schId: z.string(), // Schedule ID (required for schedule-level positions)
    pos: z.number(), // Schedule-local position
    dueOn: z
      .date()
      .or(z.string().transform((val) => new Date(val)))
      .optional(),
    payOn: z
      .date()
      .or(z.string().transform((val) => new Date(val)))
      .optional(), // Effective date (user-adjusted or same as dueOn)
    amt: z.number().optional(),
    schedule: z
      .object({
        amt: z.number().optional(),
      })
      .optional(),
    item: z.object({
      id: z.string(),
      nm: z.string().optional(),
      des: z.string().optional(),
      act: z.string().optional(),
      cat: z.string().optional(),
    }),
    change: z
      .object({
        id: z.string().optional(),
        nm: z.string().optional(),
        des: z.string().optional(),
        amt: z.number().optional(),
        act: z.string().optional(),
        cat: z.string().optional(),
        pdOn: z
          .date()
          .or(z.string().transform((val) => new Date(val)))
          .optional(),
      })
      .optional(),
  }),
  status: z.enum(['R', 'D']), // Only Resolved or Deleted can be created
});

// Type exports
// FlowEventStatusType is the 'S'|'P'|'R'|'D' schema union; the RUNTIME enum
// FlowEventStatus lives in types/budget-tracker.ts (long-standing enum/union
// disambiguation).
export type FlowEventStatusType = z.infer<typeof FlowEventStatusSchema>;
export type HistoryItemBase = z.infer<typeof HistoryItemBaseSchema>;
export type HistoryItem = z.infer<typeof HistoryItemSchema>;
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;
export type CreateHistoryEntry = z.infer<typeof CreateHistoryEntrySchema>;
