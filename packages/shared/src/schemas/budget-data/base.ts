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
import {
  printedProductCodeSchema,
  refineReceiptLineProductCode,
} from '../../utils/receiptProductCode';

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
 * Budget schema for BACKUP files only (mirrors the baseFlowSchema /
 * baseBackupFlowSchema split). Extends the AI budget schema with
 * `receiptsFirst` (receipt plan 2026-08-06 D2): a backup of a receipts-first
 * budget must carry the mode, because restore is the flag's only
 * creation-time entry point for a restored budget and no update path can
 * ever set it afterwards. The AI creation protocol deliberately stays on
 * baseBudgetSchema: its `.strip()` drops a stray `receiptsFirst`, so AI
 * budget creation structurally cannot set the mode.
 */
export const baseBackupBudgetSchema = baseBudgetSchema
  .extend({
    receiptsFirst: z.boolean().optional(),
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
 * Flow schema - budget flows with recurring schedules only (for AI)
 */
export const baseFlowSchema = z
  .object({
    nm: z.string().min(1).max(50),
    des: z.string().max(1000).optional(),
    act: z.string().min(1).max(50), // Account name
    cat: z.string().min(1).max(50), // Category name
    xfr: z.string().max(50).optional(), // Transfer destination account
    auto: z.boolean().optional(),
    // AI wire: `trk` means "variable spending tracked across the period"
    // (e.g. groceries). importBudget maps it to prg+rng on the created flow.
    trk: z.boolean().optional(),
    bnk: z.string().max(100).optional(), // Bank merchant pattern
    pld: z.string().optional(), // Plaid recurring stream ID for deterministic sync
    sch: z.array(baseRecurringScheduleSchema).min(1),
  })
  .strip();

/**
 * Flow schema for backup - supports both recurring and one-time schedules
 */
export const baseBackupFlowSchema = z
  .object({
    nm: z.string().min(1).max(50),
    des: z.string().max(1000).optional(),
    act: z.string().min(1).max(50), // Account name
    cat: z.string().min(1).max(50), // Category name
    xfr: z.string().max(50).optional(), // Transfer destination account
    auto: z.boolean().optional(),
    // Post-109 backups carry prg/rng; `trk` is accepted for pre-109 backups
    // (restore maps trk:true to both settings on).
    prg: z.boolean().optional(),
    rng: z.boolean().optional(),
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
 *
 * NOTE (Item -> Flow rename, slice 5.1 / decision L7): this RAW shape keeps
 * the legacy `items` array key - it IS the AI budget-creation output protocol
 * (the creation prompt teaches it, Gemini structured outputs are generated
 * from it). Parsing normalizes it onto the canonical `flows` key via
 * {@link legacyItemsKeyToFlows}, so everything downstream of a parse speaks
 * `flows`.
 */
export const aiBudgetDataRawSchema = z
  .object({
    backupDate: rawDateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    items: z.array(baseFlowSchema),
  })
  .strip();

/**
 * Canonical (parsed) AI budget data shape: the Flow-named `flows` key.
 * Not exported: parse through {@link baseBudgetDataSchema}.
 */
const aiBudgetDataCanonicalSchema = z
  .object({
    backupDate: rawDateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    flows: z.array(baseFlowSchema),
  })
  .strip();

/**
 * Legacy-key normalizer (Item -> Flow rename, slice 5.1 / locked decision L7):
 * maps the old `items`-keyed budget-data/backup shape onto the canonical
 * `flows` key before validation. Exported backup files outlive app sessions
 * and the AI budget-creation protocol still emits `items`, so parsing accepts
 * BOTH keys forever; when both are somehow present, `flows` wins and the
 * schema's `.strip()` drops the stray `items`.
 */
export function legacyItemsKeyToFlows(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const obj = value as Record<string, unknown>;
  if (obj.flows !== undefined || obj.items === undefined) return value;
  const { items, ...rest } = obj;
  return { ...rest, flows: items };
}

/**
 * AI budget data schema with preprocessing.
 * Use this for parsing/validating AI responses.
 * The preprocess function normalizes AI quirks before Zod validates, then
 * maps the legacy `items` key onto the canonical `flows` key (L7).
 */
export const baseBudgetDataSchema = z.preprocess(
  (val) => legacyItemsKeyToFlows(normalizeAIResponse(val)),
  aiBudgetDataCanonicalSchema,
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
    // Printed product code (migration 132). A backup file is user-editable, so
    // the same shape contract the editor save uses applies on restore: this
    // column is product identity, never free text.
    upc: printedProductCodeSchema.optional(),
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
  .strip()
  .superRefine(refineReceiptLineProductCode);

/**
 * Receipt in a backup. The backup format is name-based (no entity IDs
 * survive restore), so event attachments (schedule/position/history) and
 * transaction hashes are intentionally NOT included - receipts restore
 * unattached with full parsed data, line items, and image references.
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
 * Backup data schema - supports both recurring and one-time schedules.
 * Use for backup/restore where users may have one-time flows.
 *
 * Wire format (slice 5.1 / locked decision L7): EXPORT emits the Flow-named
 * `flows` array key; IMPORT accepts both `flows` and the legacy `items` key
 * (old exported files outlive sessions; AI-created budget data also still
 * arrives `items`-keyed). Parsed output always carries `flows`.
 */
export const baseBackupDataSchema = z.preprocess(
  legacyItemsKeyToFlows,
  z
    .object({
      backupDate: rawDateStringSchema,
      backupType: z.enum(['partial', 'complete']),
      budget: baseBackupBudgetSchema,
      accounts: z.array(baseAccountSchema).min(1),
      categories: z.array(baseCategorySchema).min(1),
      flows: z.array(baseBackupFlowSchema),
      // Optional for backward compatibility with pre-receipt backups
      receipts: z.array(baseReceiptBackupSchema).optional(),
      merchantAliases: z.array(baseMerchantAliasBackupSchema).optional(),
    })
    .strip(),
);

// =============================================================================
// Type Exports
// =============================================================================

// AI schema types (recurring only). BaseBudgetData is the PARSED (canonical,
// `flows`-keyed) shape; the raw `items`-keyed AI protocol shape stays available
// as BaseBudgetDataRaw for code that builds/teaches the wire format.
export type BaseBudgetData = z.infer<typeof aiBudgetDataCanonicalSchema>;
export type BaseBudgetDataRaw = z.infer<typeof aiBudgetDataRawSchema>;
export type BaseRecurringSchedule = z.infer<typeof baseRecurringScheduleSchema>;
export type BaseWeeklySchedule = z.infer<typeof baseWeeklyScheduleSchema>;
export type BaseMonthlySchedule = z.infer<typeof baseMonthlyScheduleSchema>;
export type BaseFlow = z.infer<typeof baseFlowSchema>;

// Backup schema types (supports one-time schedules too)
export type BaseBackupData = z.infer<typeof baseBackupDataSchema>;
export type BaseBackupBudget = z.infer<typeof baseBackupBudgetSchema>;
export type BaseFullSchedule = z.infer<typeof baseFullScheduleSchema>;
export type BaseOneTimeSchedule = z.infer<typeof baseOneTimeScheduleSchema>;
export type BaseBackupFlow = z.infer<typeof baseBackupFlowSchema>;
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

// NOTE (Item -> Flow rename): backup EXPORT and parsed data speak `flows`
// (slice 5.1); the raw AI-creation protocol and legacy backup files stay
// `items`-keyed and are normalized on parse (locked decision L7).
