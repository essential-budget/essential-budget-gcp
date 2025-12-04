/**
 * AI-Flexible Schema Helpers
 *
 * Zod schema helpers that normalize AI response quirks into type-safe values.
 * These handle common AI output issues:
 * - null for optional fields → normalized to undefined or default
 * - empty strings → treated as undefined
 * - strings for numbers → coerced to numbers
 * - whitespace in strings → trimmed
 * - null booleans → defaulted to false
 * - missing dates → defaulted to today
 * - invalid icons → fallback to default icon
 */

import { z } from 'zod';
import { iconEnumValues } from '../validation-helpers';
import { normalizeAIResponse } from './normalize';
import {
  baseWeeklyScheduleSchema as rawWeeklyScheduleSchema,
  baseMonthlyScheduleSchema as rawMonthlyScheduleSchema,
  baseOneTimeScheduleSchema as rawOneTimeScheduleSchema,
  baseRecurringScheduleSchema as rawRecurringScheduleSchema,
  baseItemSchema as rawItemSchema,
  baseAccountSchema as rawAccountSchema,
  baseCategorySchema as rawCategorySchema,
} from './base';

// =============================================================================
// Primitive Helpers
// =============================================================================

/**
 * Nullable string with max length.
 * - Trims whitespace
 * - Returns undefined for null, undefined, or empty/whitespace-only strings
 * - Truncates to maxLength
 */
export function nullableString(maxLength: number) {
  return z.preprocess((val) => {
    if (val === null || val === undefined) return undefined;
    if (typeof val !== 'string') return val;
    const trimmed = val.trim();
    if (trimmed === '') return undefined;
    return trimmed.slice(0, maxLength);
  }, z.string().max(maxLength).optional());
}

/**
 * Required string with min/max length validation.
 * - Trims whitespace
 * - Rejects null, undefined, or empty strings
 */
export function requiredString(minLength: number, maxLength: number) {
  return z.string().trim().min(minLength).max(maxLength);
}

/**
 * Nullable number with min/max bounds.
 * - Coerces strings to numbers
 * - Returns undefined for null, undefined, empty string, NaN, or out-of-bounds
 */
export function nullableNumber(min: number, max: number) {
  return z.preprocess((val) => {
    if (val === null || val === undefined) return undefined;
    if (val === '') return undefined;
    const num = typeof val === 'string' ? parseInt(val, 10) : val;
    if (typeof num !== 'number' || isNaN(num)) return undefined;
    if (num < min || num > max) return undefined;
    return num;
  }, z.number().int().min(min).max(max).optional());
}

/**
 * Required integer with min/max bounds.
 * - Coerces strings to integers via parseInt
 * - Validates as integer (rejects floats)
 */
export function coercedInt(min: number, max: number) {
  return z.preprocess((val) => {
    if (typeof val === 'string') return parseInt(val, 10);
    return val;
  }, z.number().int().min(min).max(max));
}

/**
 * Nullable boolean that defaults to false.
 * - null → false
 * - undefined → false
 * - true/false pass through
 */
export const nullableBoolean = z.preprocess(
  (val) => (val === null || val === undefined ? false : val),
  z.boolean()
);

/**
 * Date string pattern (YYYY-MM-DD)
 */
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Nullable date string.
 * - Accepts YYYY-MM-DD format
 * - Returns undefined for null/undefined
 */
export const nullableDate = z.preprocess((val) => {
  if (val === null || val === undefined) return undefined;
  return val;
}, z.string().regex(datePattern).optional());

/**
 * Date string with default to today.
 * - Accepts YYYY-MM-DD format
 * - Defaults to today's date for null, undefined, or empty string
 */
export const dateWithDefault = z.preprocess((val) => {
  if (val === null || val === undefined || val === '') {
    return new Date().toISOString().split('T')[0];
  }
  return val;
}, z.string().regex(datePattern));

/**
 * Literal true with default.
 * - For recurring schedules where rep must be true
 * - Defaults to true for null/undefined
 */
export const literalTrueWithDefault = z.preprocess(
  (val) => (val === null || val === undefined ? true : val),
  z.literal(true)
);

/**
 * Flexible icon schema.
 * - Valid icons pass through
 * - Invalid icons fall back to default (GripHorizontal)
 */
const DEFAULT_ICON = 'GripHorizontal';
export const flexibleIconSchema = z.preprocess((val) => {
  if (typeof val !== 'string' || val.trim() === '') return DEFAULT_ICON;
  const trimmed = val.trim();
  // Check if valid icon (case-sensitive)
  if (iconEnumValues.includes(trimmed as (typeof iconEnumValues)[number])) {
    return trimmed;
  }
  return DEFAULT_ICON;
}, z.enum(iconEnumValues));

// =============================================================================
// Flexible Entity Schemas (with AI quirk normalization)
// =============================================================================

/**
 * Weekly schedule with AI quirk handling.
 * Wraps raw schema with preprocessing.
 */
export const baseWeeklyScheduleSchema = z.preprocess(
  normalizeAIResponse,
  rawWeeklyScheduleSchema
);

/**
 * Monthly schedule with AI quirk handling.
 */
export const baseMonthlyScheduleSchema = z.preprocess(
  normalizeAIResponse,
  rawMonthlyScheduleSchema
);

/**
 * One-time schedule with AI quirk handling.
 */
export const baseOneTimeScheduleSchema = z.preprocess(
  normalizeAIResponse,
  rawOneTimeScheduleSchema
);

/**
 * Recurring schedule (weekly or monthly) with AI quirk handling.
 */
export const baseRecurringScheduleSchema = z.preprocess(
  normalizeAIResponse,
  rawRecurringScheduleSchema
);

/**
 * Item schema with AI quirk handling.
 */
export const baseItemSchema = z.preprocess(normalizeAIResponse, rawItemSchema);

/**
 * Account schema with AI quirk handling.
 */
export const baseAccountSchema = z.preprocess(
  normalizeAIResponse,
  rawAccountSchema
);

/**
 * Category schema with AI quirk handling.
 */
export const baseCategorySchema = z.preprocess(
  normalizeAIResponse,
  rawCategorySchema
);

// =============================================================================
// Type Exports
// =============================================================================

export type BaseWeeklySchedule = z.infer<typeof baseWeeklyScheduleSchema>;
export type BaseMonthlySchedule = z.infer<typeof baseMonthlyScheduleSchema>;
export type BaseOneTimeSchedule = z.infer<typeof baseOneTimeScheduleSchema>;
export type BaseRecurringSchedule = z.infer<typeof baseRecurringScheduleSchema>;
export type BaseItem = z.infer<typeof baseItemSchema>;
export type BaseAccount = z.infer<typeof baseAccountSchema>;
export type BaseCategory = z.infer<typeof baseCategorySchema>;
