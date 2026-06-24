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
import { currencyCodeSchema } from '../validation-helpers';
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
    thmId: z.uuid().optional(), // Theme ID (for restore with theme)
    icnSetId: z.uuid().optional(), // Icon Set ID (for restore with icon set)
  })
  .strip();

/**
 * Raw account schema - bank accounts
 * Standalone without imports from account.schema.ts to avoid transforms.
 * Note: clr (color) removed - colors are now computed dynamically from theme palette.
 * Note: icn accepts any string - unknown icons will show X fallback at render time.
 */
export const baseAccountSchema = z
  .object({
    nm: z.string().min(1).max(50),
    icn: z.string().max(100), // Accepts any icon name; unknown icons show X fallback
    des: z.string().max(1000).optional(),
    // Balance in cents - explicit bounds to avoid MAX_SAFE_INTEGER in JSON Schema
    bal: z
      .number()
      .int()
      .min(-MAX_AMOUNT_CENTS)
      .max(MAX_AMOUNT_CENTS)
      .optional(),
    // Account type: checking or savings
    typ: z.enum(['checking', 'savings']).optional().default('checking'),
  })
  .strip();

/**
 * Raw category schema - income/expense/transfer categories
 * Standalone without imports from category.schema.ts to avoid transforms.
 * Note: clr (color) removed - colors are now computed dynamically from theme palette.
 * Note: icn accepts any string - unknown icons will show X fallback at render time.
 */
export const baseCategorySchema = z
  .object({
    nm: z.string().min(1).max(50),
    typ: z.enum(['I', 'E', 'T']),
    icn: z.string().max(100), // Accepts any icon name; unknown icons show X fallback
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
    pld: z.string().optional(), // Plaid recurring stream ID for deterministic sync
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
    pld: z.string().optional(), // Plaid recurring stream ID for deterministic sync
    sch: z.array(baseFullScheduleSchema).min(1),
  })
  .strip();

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
  })
  .strip();

/**
 * AI budget data schema with preprocessing.
 * Use this for parsing/validating AI responses.
 * The preprocess function normalizes AI quirks before Zod validates.
 */
export const baseBudgetDataSchema = z.preprocess(
  normalizeAIResponse,
  aiBudgetDataRawSchema,
);

// =============================================================================
// Receipt backup schemas (receipt plan 1 section 6)
// =============================================================================

/**
 * Receipt line item in a backup. Mirrors receipt_line_items minus IDs.
 */
export const baseReceiptLineItemBackupSchema = z
  .object({
    line: z.number().int(),
    raw: z.string(),
    nm: z.string().optional(),
    brand: z.string().optional(),
    prod: z.string().optional(),
    qty: z.number().optional(),
    unit: z.string().optional(),
    unitPrice: z.number().int().optional(),
    tot: z.number().int(),
    disc: z.boolean().optional(),
    catHint: z.string().optional(),
    taxable: z.boolean().nullish(),
    ded: z.boolean().optional(),
    taxonomyVer: z.number().int().optional(),
  })
  .strip();

/**
 * Receipt in a backup. The backup format is name-based (no entity IDs
 * survive restore), so event attachments (schedule/position/history) and
 * transaction hashes are intentionally NOT included - receipts restore
 * unattached with full parsed data, line items, and image references.
 * `paidFromAccount` carries the account NAME and is remapped on restore.
 * Images are not embedded; `img`/`thumb` restore by Storage reference.
 */
export const baseReceiptBackupSchema = z
  .object({
    pst: z.enum(['P', 'C', 'F', 'H']).optional(),
    mer: z.string().optional(),
    merN: z.string().optional(),
    addr: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postal: z.string().optional(),
    country: z.string().optional(),
    dt: z.string().optional(), // receipt date, YYYY-MM-DD
    sub: z.number().int().optional(),
    tax: z.number().int().optional(),
    tip: z.number().int().optional(),
    tot: z.number().int().optional(),
    cur: z.string().optional(),
    img: z.string().optional(),
    thumb: z.string().optional(),
    phash: z.string().optional(),
    sha: z.string().optional(),
    model: z.string().optional(),
    conf: z.number().optional(),
    corrected: z.boolean().optional(),
    fp: z.string().optional(),
    paidFromAccount: z.string().optional(),
    lines: z.array(baseReceiptLineItemBackupSchema).optional(),
  })
  .strip();

/**
 * Learned merchant alias in a backup (receipt plan 1 section 7.7).
 */
export const baseMerchantAliasBackupSchema = z
  .object({
    mer: z.string(),
    bank: z.string(),
    cnt: z.number().int().optional(),
  })
  .strip();

/**
 * Raw backup data schema - supports both recurring and one-time schedules.
 * Use for backup/restore where users may have one-time items.
 */
export const baseBackupDataSchema = z
  .object({
    backupDate: rawDateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    items: z.array(baseBackupItemSchema),
    // Optional for backward compatibility with pre-receipt backups
    receipts: z.array(baseReceiptBackupSchema).optional(),
    merchantAliases: z.array(baseMerchantAliasBackupSchema).optional(),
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
export type BaseReceiptBackup = z.infer<typeof baseReceiptBackupSchema>;
export type BaseReceiptLineItemBackup = z.infer<
  typeof baseReceiptLineItemBackupSchema
>;
export type BaseMerchantAliasBackup = z.infer<
  typeof baseMerchantAliasBackupSchema
>;

// Shared types
export type BaseAccount = z.infer<typeof baseAccountSchema>;
export type BaseCategory = z.infer<typeof baseCategorySchema>;
