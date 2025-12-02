/**
 * Base Budget Data Schema
 *
 * Flexible schema that accepts AI quirks (null for optional fields).
 * Used as the foundation for both AI budget creation and backup/restore.
 *
 * Key design decisions:
 * - Optional fields accept null and normalize to undefined
 * - Required fields remain strict
 * - No cross-entity refinements here (added by backup schema)
 */

import { z } from 'zod';
import {
  dateStringSchema,
  iconEnumValues,
  colorRequiredSchema,
} from '../validation-helpers';
import { BudgetBaseSchema } from '../budget-tracker/budget.schema';
import { AccountBaseSchema } from '../budget-tracker/account.schema';
import { CategoryBaseSchema } from '../budget-tracker/category.schema';
import {
  CustomIconBackupSchema,
  CustomIconCategoryBackupSchema,
} from '../budget-tracker/custom-icon.schema';

// =============================================================================
// AI-Flexible Helpers
// =============================================================================
// These handle common AI response quirks:
// - null for optional fields → normalized to undefined or default
// - empty strings → treated as undefined
// - strings for numbers → coerced to numbers
// - whitespace in strings → trimmed

/**
 * String that trims whitespace and treats empty/null as undefined
 */
export const nullableString = (maxLength: number) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((val) => {
      if (val === null || val === undefined) return undefined;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed.slice(0, maxLength);
    });

/**
 * Required string with trimming (for names, etc.)
 */
export const requiredString = (minLength: number, maxLength: number) =>
  z
    .string()
    .transform((val) => val.trim())
    .pipe(z.string().min(minLength).max(maxLength));

/**
 * Number that coerces strings and handles null
 */
export const nullableNumber = (min: number, max: number) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((val) => {
      if (val === null || val === undefined || val === '') return undefined;
      const num = typeof val === 'string' ? parseInt(val, 10) : val;
      if (isNaN(num) || num < min || num > max) return undefined;
      return num;
    });

/**
 * Required integer that coerces strings
 */
export const coercedInt = (min: number) =>
  z
    .union([z.number(), z.string()])
    .transform((val) => (typeof val === 'string' ? parseInt(val, 10) : val))
    .pipe(z.number().int().min(min));

/**
 * Boolean that accepts null and defaults to false
 */
export const nullableBoolean = z
  .union([z.boolean(), z.null()])
  .optional()
  .transform((val) => val ?? false);

/**
 * Date string that handles null
 */
export const nullableDate = z
  .union([dateStringSchema, z.null()])
  .optional()
  .transform((val) => (val === null ? undefined : val));

/**
 * Date string that defaults to today when missing/null
 * Used for schedule begin dates where AI often omits the value
 */
export const dateWithDefault = z
  .union([dateStringSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined || val === '') {
      // Default to today's date in YYYY-MM-DD format
      return new Date().toISOString().split('T')[0];
    }
    return val;
  });

/**
 * Literal true that defaults when missing/null
 * Used for `rep` field in recurring schedules - AI often omits it
 * thinking "obviously it's recurring"
 */
export const literalTrueWithDefault = z
  .union([z.literal(true), z.null()])
  .optional()
  .transform(() => true as const);

/**
 * Flexible icon schema that falls back to default when AI uses invalid icon
 * AI often uses icons like "ArrowRight", "ArrowLeftRight" that aren't in our set
 */
const DEFAULT_ICON = 'GripHorizontal' as const; // Neutral fallback icon
export const flexibleIconSchema = z
  .string()
  .transform((val) => {
    // Check if it's a valid icon
    if (iconEnumValues.includes(val as any)) {
      return val as (typeof iconEnumValues)[number];
    }
    // Fallback to default for invalid icons
    console.warn(`Invalid icon "${val}" - using default "${DEFAULT_ICON}"`);
    return DEFAULT_ICON;
  });

// =============================================================================
// Schedule Schemas
// =============================================================================

/**
 * Coerced array element (handles strings in numeric arrays)
 */
const coercedArrayInt = (min: number, max: number) =>
  z.union([z.number(), z.string()])
    .transform((val) => (typeof val === 'string' ? parseInt(val, 10) : val))
    .pipe(z.number().int().min(min).max(max));

/**
 * Weekly schedule - requires dys array
 */
export const baseWeeklyScheduleSchema = z.object({
  amt: coercedInt(0),
  rep: literalTrueWithDefault, // Defaults to true if AI omits it
  weekly: z.literal(true),
  dys: z.array(coercedArrayInt(1, 7)).min(1).max(7),
  evy: nullableNumber(1, 99),
  beg: dateWithDefault, // Defaults to today if AI omits it
  end: nullableDate,
  hasEnd: nullableBoolean,
});

/**
 * Monthly schedule - requires dts array
 */
export const baseMonthlyScheduleSchema = z.object({
  amt: coercedInt(0),
  rep: literalTrueWithDefault, // Defaults to true if AI omits it
  weekly: z.literal(false),
  dts: z.array(coercedArrayInt(1, 32)).min(1).max(32),
  evy: nullableNumber(1, 99),
  beg: dateWithDefault, // Defaults to today if AI omits it
  end: nullableDate,
  hasEnd: nullableBoolean,
});

/**
 * One-time schedule - requires on date
 */
export const baseOneTimeScheduleSchema = z.object({
  amt: coercedInt(0),
  rep: z.literal(false),
  on: dateStringSchema,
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
// Entity Schemas
// =============================================================================

/**
 * Budget schema - core budget metadata
 */
export const baseBudgetSchema = BudgetBaseSchema.omit({ sort: true }).strip();

/**
 * Nullable integer that coerces strings (for balance, etc.)
 */
const nullableCoercedInt = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (val === null || val === undefined || val === '') return undefined;
    const num = typeof val === 'string' ? parseInt(val, 10) : val;
    return isNaN(num) ? undefined : Math.floor(num);
  });

/**
 * Account schema - bank accounts
 */
export const baseAccountSchema = AccountBaseSchema.omit({ sort: true })
  .extend({
    icn: flexibleIconSchema, // Falls back to default for invalid icons
    clr: colorRequiredSchema,
    bg: colorRequiredSchema,
    des: nullableString(1000),
    bal: nullableCoercedInt,
  })
  .strip();

/**
 * Category schema - income/expense/transfer categories
 */
export const baseCategorySchema = CategoryBaseSchema.omit({ sort: true })
  .extend({
    icn: flexibleIconSchema, // Falls back to default for invalid icons
    clr: colorRequiredSchema,
    bg: colorRequiredSchema,
    des: nullableString(1000),
  })
  .strip();

/**
 * Item schema - budget line items with recurring schedules only (for AI)
 */
export const baseItemSchema = z
  .object({
    nm: requiredString(1, 50),
    des: nullableString(1000),
    act: requiredString(1, 50), // Account name
    cat: requiredString(1, 50), // Category name
    xfr: nullableString(50), // Transfer destination account
    auto: nullableBoolean,
    trk: nullableBoolean,
    bnk: nullableString(100), // Bank merchant pattern
    sch: z.array(baseRecurringScheduleSchema).min(1),
  })
  .strip();

/**
 * Item schema for backup - supports both recurring and one-time schedules
 */
export const baseBackupItemSchema = z
  .object({
    nm: requiredString(1, 50),
    des: nullableString(1000),
    act: requiredString(1, 50), // Account name
    cat: requiredString(1, 50), // Category name
    xfr: nullableString(50), // Transfer destination account
    auto: nullableBoolean,
    trk: nullableBoolean,
    bnk: nullableString(100), // Bank merchant pattern
    sch: z.array(baseFullScheduleSchema).min(1),
  })
  .strip();

// =============================================================================
// Main Data Schema (Base - No Refinements)
// =============================================================================

/**
 * Base budget data schema - flexible, no cross-entity validation
 * Use this for AI responses where we just need to parse the data.
 * Only supports recurring schedules.
 */
export const baseBudgetDataSchema = z
  .object({
    backupDate: dateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: baseBudgetSchema,
    accounts: z.array(baseAccountSchema).min(1),
    categories: z.array(baseCategorySchema).min(1),
    items: z.array(baseItemSchema),
    customIcons: z.array(CustomIconBackupSchema).optional(),
    customIconCategories: z.array(CustomIconCategoryBackupSchema).optional(),
  })
  .strip();

/**
 * Full backup data schema - supports both recurring and one-time schedules
 * Use this for backup/restore where users may have one-time items.
 */
export const baseBackupDataSchema = z
  .object({
    backupDate: dateStringSchema,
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
export type BaseBudgetData = z.infer<typeof baseBudgetDataSchema>;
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
