import { z } from 'zod';
import {
  ScheduleBaseSchema,
  ScheduleSchema,
  ScheduleForItemUpdateSchema,
} from './schedule.schema';
import {
  nameSchema,
  descriptionSchema,
  sortOrderSchema,
} from '../validation-helpers';

/**
 * Item Schema - Matches Item interface from budget-tracker.ts
 */

// Transaction hash schema
const TransactionHashSchema = z.object({
  h: z.string(), // SHA256 hash of transaction (date + description + amount)
  d: z.date().or(z.string().transform((val) => new Date(val))), // Date when transaction was processed (for lazy pruning)
});

// Base item schema (for backups - no ID, no bgt)
export const ItemBaseSchema = z.object({
  // The display name of the item
  nm: nameSchema,
  // Optional description for the item
  des: descriptionSchema,
  // The account id
  act: z.string(),
  // The category id
  cat: z.string(),
  // Transfer destination account id (only for Transfer-type items)
  xfr: z.string().optional(),
  // Indicator that the income or expense item has auto-pay
  auto: z.boolean(),
  // The sort order of the item
  sort: sortOrderSchema,
  // Optional: How this item appears on bank statements (Premium feature)
  bnk: z.string().nullish(),
  // Optional: Transaction Tracking - allows AI to match transactions and track spending against budget
  trk: z.boolean().nullish(),
  // Optional: Plaid recurring stream ID for deterministic budget sync
  plaidStreamId: z.string().nullish(),
  // Transaction hashes for idempotent processing
  // Each hash represents a unique transaction that has been processed
  // Prevents duplicate processing when same file uploaded multiple times
  txHsh: z.array(TransactionHashSchema).optional(),
  // This object is for runtime use only, it is not persisted to the database.
  sch: z.array(ScheduleBaseSchema), // schedules
});

// Runtime item schema (includes ID, bgt, and timestamp)
export const ItemSchema = ItemBaseSchema.extend({
  // The item id
  id: z.string(),
  // The budget id
  bgt: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
  // Version number for optimistic locking (increments on each update)
  ver: z.number().int().positive().optional(),
  sch: z.array(ScheduleSchema), // schedules with IDs
});

// Item creation schema (for API)
// Note: des, auto, sort are optional because the backend provides defaults
// Note: del and res arrays are now at schedule level, not item level
export const CreateItemSchema = ItemBaseSchema.omit({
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

// Item update schema (for API)
// Include sch field to allow schedule updates (positions are now managed at schedule level)
// Uses ScheduleForItemUpdateSchema which has optional id - existing schedules have id, new ones don't
export const UpdateItemSchema = ItemBaseSchema.omit({ txHsh: true, sch: true })
  .partial()
  .extend({
    sch: z.array(ScheduleForItemUpdateSchema).optional(),
    // Version for optimistic locking - if provided, update fails if version doesn't match
    ver: z.number().int().positive().optional(),
  });

// Position update schemas
export const MarkPositionSchema = z.object({
  position: z.number(),
});

// Type exports
export type ItemBase = z.infer<typeof ItemBaseSchema>;

// ItemPersisted is the database/schema type (without runtime-only properties)
export type ItemPersisted = z.infer<typeof ItemSchema>;

export type CreateItem = z.infer<typeof CreateItemSchema>;
export type UpdateItem = z.infer<typeof UpdateItemSchema>;
export type MarkPosition = z.infer<typeof MarkPositionSchema>;

/**
 * ItemTopic - Item type for Google Cloud Pub/Sub messages
 * Excludes runtime-only reference objects (category, account) that clients can hydrate from their own cache
 */
export type ItemTopic = ItemPersisted;
