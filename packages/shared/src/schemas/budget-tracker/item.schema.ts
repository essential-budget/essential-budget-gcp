import { z } from 'zod';
import { ScheduleBaseSchema, ScheduleSchema } from './schedule.schema';
import { nameSchema, descriptionSchema, sortOrderSchema } from '../validation-helpers';

/**
 * Item Schema - Matches Item interface from budget-tracker.ts
 */

// Transaction hash schema
const TransactionHashSchema = z.object({
  h: z.string(), // SHA256 hash of transaction (date + description + amount)
  d: z.date().or(z.string().transform(val => new Date(val))), // Date when transaction was processed (for lazy pruning)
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
  // Optional: Track actual spending - allows AI to match transactions and track spending against budget
  trk: z.boolean().nullish(),
  // The positions of every item event that has been deleted.
  // Item events are calculated at runtime from schedules
  // so there is no item event id representing a persisted object.
  del: z.array(z.number()).optional(),
  // The positions of every item event that has been resolved.
  // Item events are calculated at runtime from schedules
  // so there is no item event id representing a persisted object.
  res: z.array(z.number()).optional(),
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
  sch: z.array(ScheduleSchema), // schedules with IDs
});

// Item creation schema (for API)
// Note: des, auto, sort are optional because the backend provides defaults
export const CreateItemSchema = ItemBaseSchema.omit({ del: true, res: true, txHsh: true, sch: true, des: true, auto: true, sort: true }).extend({
  des: descriptionSchema.optional(),
  auto: z.boolean().optional(),
  sort: sortOrderSchema.optional(),
  sch: z.array(ScheduleBaseSchema).optional(),
});

// Item update schema (for API)
// Include sch, del, and res fields to allow schedule updates and position management
export const UpdateItemSchema = ItemBaseSchema.omit({ txHsh: true, sch: true }).partial().extend({
  sch: z.array(ScheduleBaseSchema).optional(), // Optional schedule updates
  // del and res are kept from ItemBaseSchema (already optional) to support Fresh Start vs Preserve Sequence strategies
});

// Position update schemas
export const MarkPositionSchema = z.object({
  position: z.number(),
});

// Transaction hash schema for API
export const AddTransactionHashSchema = z.object({
  hash: z.string(),
  date: z.date().or(z.string().transform(val => new Date(val))),
});

// Type exports
export type ItemBase = z.infer<typeof ItemBaseSchema>;

// ItemPersisted is the database/schema type (without runtime-only properties)
export type ItemPersisted = z.infer<typeof ItemSchema>;

export type CreateItem = z.infer<typeof CreateItemSchema>;
export type UpdateItem = z.infer<typeof UpdateItemSchema>;
export type MarkPosition = z.infer<typeof MarkPositionSchema>;
export type AddTransactionHash = z.infer<typeof AddTransactionHashSchema>;

/**
 * ItemTopic - Item type for Google Cloud Pub/Sub messages
 * Excludes runtime-only reference objects (category, account) that clients can hydrate from their own cache
 */
export type ItemTopic = ItemPersisted;