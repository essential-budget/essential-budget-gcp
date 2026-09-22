import { z } from 'zod';
import { FlowEventStatusSchema } from './history.schema';

/**
 * FlowEventChange Schema - Matches the FlowEventChange interface from
 * budget-tracker.ts. A Flow Event Change is the persisted per-event override
 * record for a generated Flow Event.
 */

/**
 * Transaction Schema (for FlowEventChanges)
 *
 * **Purpose**: Represents user-created transactions linked to specific
 * flow event changes for tracking actual spending against budgeted amounts.
 *
 * **Key Fields**:
 * - `id`: Unique transaction identifier
 * - `amount`: Actual transaction amount
 * - `date`: Date object or ISO string
 * - `description`: Optional user-provided description
 * - `rcptId`: Receipt this transaction was posted from, if any. A
 *   receipt-linked transaction is read-only in the event editor: edits belong
 *   on the receipt (re-confirm re-posts it), and a direct amount/date change
 *   here would silently diverge from the receipt's lines.
 *
 * **Note**: This is different from the Transaction type in transaction.schema.ts,
 * which represents bank statement imports with hash/type/balance/raw fields.
 */
const TransactionSchema = z.object({
  id: z.string(),
  amount: z.number(),
  date: z.date().or(z.string().transform((val) => new Date(val))),
  description: z.string().optional(),
  rcptId: z.string().optional(),
  /** True when this receipt row is waiting on the bank or on Resolve Event. */
  def: z.boolean().optional(),
  /** True when Match Transactions posted this row from a bank charge. */
  bnk: z.boolean().optional(),
});

// Base change schema (for backups - no ID, no budgetId)
export const FlowEventChangeBaseSchema = z.object({
  // Changes are unique by schedule_id and pos.
  // FIELD NAME is a stable wire key (`itemId`): the SELECT aliases bridge the
  // renamed flow_id column to it (recorded accepted debt, slice 6.1).
  itemId: z.string(),
  schId: z.string(), // Schedule ID - changes are per-schedule
  /** The schedule-local position of this event instance */
  pos: z.number(),
  nm: z.string().optional(),
  des: z.string().optional(),
  cat: z.string().optional(),
  act: z.string().optional(), // ID of default account
  xfr: z.string().optional(), // ID of transfer destination account
  // Undefined unless a sort change is applied, then indicates
  // the sort order compared to other flow events with the same payOn date.
  sort: z.number().optional(),
  /** Schedule properties */
  amt: z.number().optional(),
  // Status (P=Paid, R=Resolved). If deleted the change will be lost,
  // and the pos added to the schedule's deleted array.
  sts: FlowEventStatusSchema.optional(),
  // Pay On Date - overrides the FlowEvent.dueOn date */
  payOn: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // Paid Date
  pdOn: z
    .date()
    .or(z.string().transform((val) => new Date(val)))
    .optional(),
  // Transactions array for tracking actual spending against budgeted amount
  txs: z.array(TransactionSchema).optional(),
});

// Runtime change schema (includes ID, budgetId, and timestamp)
export const FlowEventChangeSchema = FlowEventChangeBaseSchema.extend({
  id: z.string(),
  budgetId: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
  // Version number for optimistic locking (increments on each update)
  ver: z.number().int().positive().optional(),
});

// Change creation/update schema (for API)
export const UpsertChangeSchema = FlowEventChangeBaseSchema.partial()
  .required({ itemId: true, schId: true, pos: true })
  .extend({
    // Version for optimistic locking - if provided, update fails if version doesn't match
    ver: z.number().int().positive().optional(),
  });

// Change update schema (for API)
export const UpdateChangeSchema = FlowEventChangeBaseSchema.partial()
  .omit({ itemId: true, schId: true, pos: true })
  .extend({
    // Version for optimistic locking - if provided, update fails if version doesn't match
    ver: z.number().int().positive().optional(),
  });

// Add transaction schema (for API)
export const AddTransactionSchema = z.object({
  amount: z.number(),
  date: z.date().or(z.string().transform((val) => new Date(val))),
  description: z.string().optional(),
});

// Type exports
export type FlowEventChangeBase = z.infer<typeof FlowEventChangeBaseSchema>;
export type FlowEventChange = z.infer<typeof FlowEventChangeSchema>;
export type UpsertChange = z.infer<typeof UpsertChangeSchema>;
export type UpdateChange = z.infer<typeof UpdateChangeSchema>;
export type AddTransaction = z.infer<typeof AddTransactionSchema>;
