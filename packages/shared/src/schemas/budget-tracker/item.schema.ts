import { z } from 'zod';
import { ScheduleBaseSchema, ScheduleSchema } from './schedule.schema';

// Transaction hash schema
const TransactionHashSchema = z.object({
  h: z.string(), // hash
  d: z.date().or(z.string().transform(val => new Date(val))), // processed date
});

// Base item schema (for backups - no ID, no bgt)
export const ItemBaseSchema = z.object({
  nm: z.string().min(1, 'Item name is required'),
  des: z.string().optional(),
  act: z.string().optional(), // account ID
  cat: z.string().optional(), // category ID
  auto: z.boolean().default(false), // auto-pay
  sort: z.number().default(0),
  bnk: z.string().optional(), // bank description
  trk: z.boolean().default(false), // track actuals
  del: z.array(z.number()).optional(), // deleted positions
  res: z.array(z.number()).optional(), // resolved positions
  txHsh: z.array(TransactionHashSchema).optional(), // transaction hashes
  sch: z.array(ScheduleBaseSchema).optional(), // schedules
});

// Runtime item schema (includes ID and bgt)
export const ItemSchema = ItemBaseSchema.extend({
  id: z.string(),
  bgt: z.string(), // budget ID
  sch: z.array(ScheduleSchema).optional(), // schedules with IDs
});

// Item creation schema (for API)
export const CreateItemSchema = ItemBaseSchema.omit({ del: true, res: true, txHsh: true });

// Item update schema (for API)
export const UpdateItemSchema = ItemBaseSchema.omit({ sch: true, del: true, res: true, txHsh: true }).partial();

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
export type Item = z.infer<typeof ItemSchema>;
export type CreateItem = z.infer<typeof CreateItemSchema>;
export type UpdateItem = z.infer<typeof UpdateItemSchema>;
export type MarkPosition = z.infer<typeof MarkPositionSchema>;
export type AddTransactionHash = z.infer<typeof AddTransactionHashSchema>;