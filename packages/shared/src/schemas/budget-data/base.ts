/**
 * Base Budget Data Schema
 *
 * Raw schemas (no transforms) for budget data validation.
 * These generate proper JSON Schema for Gemini structured outputs.
 *
 * For AI responses, use aiBudgetDataSchema which wraps with z.preprocess()
 * to normalize AI quirks (null→undefined, string→number, etc.) before validation.
 */

import { z } from 'zod';
import { iconEnumValues, currencyCodeSchema } from '../validation-helpers';
import {
  CustomIconBackupSchema,
  CustomIconCategoryBackupSchema,
} from '../budget-tracker/custom-icon.schema';
import { normalizeAIResponse } from './normalize';

// =============================================================================
// Constants
// =============================================================================

/**
 * Maximum amount in cents ($10 billion = 1 trillion cents)
 * Explicit bounds prevent Zod from using MAX_SAFE_INTEGER which causes
 * Gemini structured outputs to fail with "too many states" errors.
 */
const MAX_AMOUNT_CENTS = 1_000_000_000_000;

/**
 * Date string pattern (YYYY-MM-DD or ISO 8601)
 * Raw version without transforms for JSON Schema generation.
 */
const rawDateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/);

/**
 * Color validation - hex (#RRGGBB) or HTML color name
 * Raw version without transforms.
 */
const rawColorSchema = z.string().min(1);

// =============================================================================
// Schedule Schemas (Raw - No Transforms)
// =============================================================================

/**
 * Weekly schedule - requires dys array
 */
export const baseWeeklyScheduleSchema = z.object({
  amt: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
  rep: z.literal(true),
  weekly: z.literal(true),
  dys: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  evy: z.number().int().min(1).max(99).optional(),
  beg: rawDateStringSchema,
  end: rawDateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
});

/**
 * Monthly schedule - requires dts array
 */
export const baseMonthlyScheduleSchema = z.object({
  amt: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
  rep: z.literal(true),
  weekly: z.literal(false),
  dts: z.array(z.number().int().min(1).max(32)).min(1).max(32),
  evy: z.number().int().min(1).max(99).optional(),
  beg: rawDateStringSchema,
  end: rawDateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
});

/**
 * One-time schedule - requires on date
 */
export const baseOneTimeScheduleSchema = z.object({
  amt: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
  rep: z.literal(false),
  on: rawDateStringSchema,
});

/**
 * Recurring-only schedule (for AI - no one-time events)
 */
export const baseRecurringScheduleSchema = z.discriminatedUnion('weekly', [
  baseWeeklyScheduleSchema,
  baseMonthlyScheduleSchema,
]);

/**
 * Full schedule schema - supports both recurring and one-time
 * Used for backup/restore where users may have one-time items
 */
export const baseFullScheduleSchema = z.union([
  baseRecurringScheduleSchema,
  baseOneTimeScheduleSchema,
]);

// =============================================================================
// Entity Schemas (Raw - No Transforms for JSON Schema Generation)
// =============================================================================

/**
 * Raw budget schema - core budget metadata
 * Standalone without imports from budget.schema.ts to avoid transforms.
 */
export const baseBudgetSchema = z
  .object({
    nm: z.string().min(1).max(50),
    cur: currencyCodeSchema,
    des: z.string().max(1000).optional(),
    ai: z.boolean().optional(), // AI-generated budget flag
    int: z.boolean().optional(), // Integrated AI (vs BYOAI) flag
  })
  .strip();

/**
 * Raw account schema - bank accounts
 * Standalone without imports from account.schema.ts to avoid transforms.
 */
export const baseAccountSchema = z
  .object({
    nm: z.string().min(1).max(50),
    icn: z.enum(iconEnumValues),
    clr: rawColorSchema,
    bg: rawColorSchema,
    des: z.string().max(1000).optional(),
    // Balance in cents - explicit bounds to avoid MAX_SAFE_INTEGER in JSON Schema
    bal: z.number().int().min(-MAX_AMOUNT_CENTS).max(MAX_AMOUNT_CENTS).optional(),
  })
  .strip();

/**
 * Raw category schema - income/expense/transfer categories
 * Standalone without imports from category.schema.ts to avoid transforms.
 */
export const baseCategorySchema = z
  .object({
    nm: z.string().min(1).max(50),
    typ: z.enum(['I', 'E', 'T']),
    icn: z.enum(iconEnumValues),
    clr: rawColorSchema,
    bg: rawColorSchema,
    des: z.string().max(1000).optional(),
    par: z.string().optional(),
  })
  .strip();

/**
 * Item schema - budget line items with recurring schedules only (for AI)
 */
export const baseItemSchema = z
  .object({
    nm: z.string().min(1).max(50),
    des: z.string().max(1000).optional(),
    act: z.string().min(1).max(50), // Account name
    cat: z.string().min(1).max(50), // Category name
    xfr: z.string().max(50).optional(), // Transfer destination account
    auto: z.boolean().optional(),
    trk: z.boolean().optional(),
    bnk: z.string().max(100).optional(), // Bank merchant pattern
    sch: z.array(baseRecurringScheduleSchema).min(1),
  })
  .strip();

/**
 * Item schema for backup - supports both recurring and one-time schedules
 */
export const baseBackupItemSchema = z
  .object({
    nm: z.string().min(1).max(50),
    des: z.string().max(1000).optional(),
    act: z.string().min(1).max(50), // Account name
    cat: z.string().min(1).max(50), // Category name
    xfr: z.string().max(50).optional(), // Transfer destination account
    auto: z.boolean().optional(),
    trk: z.boolean().optional(),
    bnk: z.string().max(100).optional(), // Bank merchant pattern
    sch: z.array(baseFullScheduleSchema).min(1),
  })
  .strip();

// =============================================================================
// Raw Custom Icon Schemas (for JSON Schema generation - no transforms)
// =============================================================================

const rawCustomIconBackupSchema = z.object({
  key: z.string().min(1).max(50),
  nm: z.string().min(1).max(100),
  svg: z.string().min(1).max(51200),
  ai: z.boolean().default(false),
  cat: z.string().max(50).nullable().optional(),
});

const rawCustomIconCategoryBackupSchema = z.object({
  nm: z.string().min(1).max(50),
  sort: z.number().int().min(0).max(10000).default(0),
});

// =============================================================================
// Main Data Schemas
// =============================================================================

/**
 * Raw budget data schema - clean types for JSON Schema generation.
 * Use this with z.toJSONSchema() for Gemini structured outputs.
 * Only supports recurring schedules.
 * All schemas are raw (no transforms) so JSON Schema is properly generated.
 */
export const aiBudgetDataRawSchema = z
  .object({
    backupDate: rawDateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    items: z.array(baseItemSchema),
    customIcons: z.array(rawCustomIconBackupSchema).optional(),
    customIconCategories: z.array(rawCustomIconCategoryBackupSchema).optional(),
  })
  .strip();

/**
 * AI budget data schema with preprocessing.
 * Use this for parsing/validating AI responses.
 * The preprocess function normalizes AI quirks before Zod validates.
 */
export const baseBudgetDataSchema = z.preprocess(
  normalizeAIResponse,
  aiBudgetDataRawSchema
);

/**
 * Raw backup data schema - supports both recurring and one-time schedules.
 * Use for backup/restore where users may have one-time items.
 * Uses the original CustomIconBackupSchema (with transforms) for validation.
 */
export const baseBackupDataSchema = z
  .object({
    backupDate: rawDateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    items: z.array(baseBackupItemSchema),
    customIcons: z.array(CustomIconBackupSchema).optional(),
    customIconCategories: z.array(CustomIconCategoryBackupSchema).optional(),
  })
  .strip();

// =============================================================================
// Type Exports
// =============================================================================

// AI schema types (recurring only)
export type BaseBudgetData = z.infer<typeof aiBudgetDataRawSchema>;
export type BaseRecurringSchedule = z.infer<typeof baseRecurringScheduleSchema>;
export type BaseWeeklySchedule = z.infer<typeof baseWeeklyScheduleSchema>;
export type BaseMonthlySchedule = z.infer<typeof baseMonthlyScheduleSchema>;
export type BaseItem = z.infer<typeof baseItemSchema>;

// Backup schema types (supports one-time schedules too)
export type BaseBackupData = z.infer<typeof baseBackupDataSchema>;
export type BaseFullSchedule = z.infer<typeof baseFullScheduleSchema>;
export type BaseOneTimeSchedule = z.infer<typeof baseOneTimeScheduleSchema>;
export type BaseBackupItem = z.infer<typeof baseBackupItemSchema>;

// Shared types
export type BaseAccount = z.infer<typeof baseAccountSchema>;
export type BaseCategory = z.infer<typeof baseCategorySchema>;
