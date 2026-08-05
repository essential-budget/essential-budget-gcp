import { z } from 'zod';
import {
  ScheduleBaseSchema,
  ScheduleSchema,
  ScheduleForFlowUpdateSchema,
} from './schedule.schema';
import {
  nameSchema,
  descriptionSchema,
  sortOrderSchema,
} from '../validation-helpers';

/**
 * Flow Schema - Matches the Flow interface from budget-tracker.ts
 *
 * A Flow is the budget parent object: the named income, expense, or transfer
 * definition that owns one or more schedules.
 */

// Transaction hash schema
const TransactionHashSchema = z.object({
  h: z.string(), // SHA256 hash of transaction (date + description + amount)
  d: z.date().or(z.string().transform((val) => new Date(val))), // Date when transaction was processed (for lazy pruning)
});

// Base flow schema (for backups - no ID, no bgt)
export const FlowBaseSchema = z.object({
  // The display name of the flow
  nm: nameSchema,
  // Optional description for the flow
  des: descriptionSchema,
  // The account id
  act: z.string(),
  // The category id
  cat: z.string(),
  // Transfer destination account id (only for Transfer-type flows)
  xfr: z.string().optional(),
  // Indicator that the income or expense flow has auto-pay
  auto: z.boolean(),
  // The sort order of the flow
  sort: sortOrderSchema,
  // Optional: How this flow appears on bank statements (Premium feature)
  bnk: z.string().nullish(),
  // Optional: Show Spending Progress - render the transaction progress bar on
  // planner rows for this flow.
  prg: z.boolean().nullish(),
  // Optional: Due Over a Date Range - each event covers the window from its
  // occurrence to the day before the next occurrence (one-time schedules use
  // their explicit End Date). Off = the event is due on a single date.
  rng: z.boolean().nullish(),
  // Optional: Plaid recurring stream ID for deterministic budget sync
  plaidStreamId: z.string().nullish(),
  // Transaction hashes for idempotent processing
  // Each hash represents a unique transaction that has been processed
  // Prevents duplicate processing when same file uploaded multiple times
  txHsh: z.array(TransactionHashSchema).optional(),
  // This object is for runtime use only, it is not persisted to the database.
  sch: z.array(ScheduleBaseSchema), // schedules
});

// Runtime flow schema (includes ID, bgt, and timestamp)
export const FlowSchema = FlowBaseSchema.extend({
  // The flow id
  id: z.string(),
  // The budget id
  bgt: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
  // Version number for optimistic locking (increments on each update)
  ver: z.number().int().positive().optional(),
  sch: z.array(ScheduleSchema), // schedules with IDs
});

// Flow creation schema (for API)
// Note: des, auto, sort are optional because the backend provides defaults
// Note: del and res arrays are now at schedule level, not flow level
export const CreateFlowSchema = FlowBaseSchema.omit({
  txHsh: true,
  sch: true,
  des: true,
  auto: true,
  sort: true,
}).extend({
  des: descriptionSchema.optional(),
  auto: z.boolean().optional(),
  sort: sortOrderSchema.optional(),
  sch: z.array(ScheduleBaseSchema).optional(),
});

// Flow update schema (for API)
// Include sch field to allow schedule updates (positions are now managed at schedule level)
// Uses ScheduleForFlowUpdateSchema which has optional id - existing schedules have id, new ones don't
export const UpdateFlowSchema = FlowBaseSchema.omit({ txHsh: true, sch: true })
  .partial()
  .extend({
    sch: z.array(ScheduleForFlowUpdateSchema).optional(),
    // Version for optimistic locking - if provided, update fails if version doesn't match
    ver: z.number().int().positive().optional(),
  });

// Position update schemas
export const MarkPositionSchema = z.object({
  position: z.number(),
});

// Type exports
export type FlowBase = z.infer<typeof FlowBaseSchema>;

// FlowPersisted is the database/schema type (without runtime-only properties)
export type FlowPersisted = z.infer<typeof FlowSchema>;

export type CreateFlow = z.infer<typeof CreateFlowSchema>;
export type UpdateFlow = z.infer<typeof UpdateFlowSchema>;
export type MarkPosition = z.infer<typeof MarkPositionSchema>;

/**
 * FlowTopic - Flow type for Google Cloud Pub/Sub messages
 * Excludes runtime-only reference objects (category, account) that clients can hydrate from their own cache
 */
export type FlowTopic = FlowPersisted;
