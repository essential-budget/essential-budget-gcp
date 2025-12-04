/**
 * AI Response Normalizer
 *
 * Normalizes AI response data before Zod validation.
 * Handles common AI quirks:
 * - null → undefined for optional fields
 * - string numbers → numbers ("123" → 123)
 * - empty strings → undefined for optional fields
 * - whitespace trimming
 * - null booleans → false
 * - missing beg date → today's date
 * - missing rep → true (for recurring schedules)
 * - invalid icons → default icon
 *
 * This allows using simple Zod schemas (no transforms) for JSON Schema generation
 * while still accepting quirky AI outputs.
 */

import { iconEnumValues } from '../validation-helpers';

const DEFAULT_ICON = 'GripHorizontal';

// Fields that should be coerced from string to number
const NUMBER_FIELDS = new Set(['amt', 'evy', 'bal', 'sort']);

// Fields that are optional strings (empty → undefined)
const OPTIONAL_STRING_FIELDS = new Set(['des', 'xfr', 'bnk', 'end']);

// Fields that are booleans (null → false)
const BOOLEAN_FIELDS = new Set(['auto', 'trk', 'hasEnd']);

// Array fields with numeric elements
const NUMERIC_ARRAY_FIELDS = new Set(['dys', 'dts']);

// Default values for missing fields
const DEFAULT_VALUES: Record<string, unknown> = {
  auto: false,
  trk: false,
  hasEnd: false,
  rep: true, // For recurring schedules
};

/**
 * Normalizes AI response data before Zod validation.
 */
export function normalizeAIResponse(data: unknown): unknown {
  if (data === null || data === undefined) return undefined;
  if (typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map((item) => normalizeAIResponse(item));
  }

  const obj = data as Record<string, unknown>;
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    result[key] = normalizeField(key, value);
  }

  // Add default values for missing fields
  for (const [key, defaultValue] of Object.entries(DEFAULT_VALUES)) {
    if (!(key in result)) {
      result[key] = defaultValue;
    }
  }

  // Add default beg date if missing and this looks like a schedule object
  // (has amt or dys/dts fields which indicate it's a schedule)
  if (!('beg' in result) && ('amt' in result || 'dys' in result || 'dts' in result)) {
    result['beg'] = getTodayDateString();
  }

  return result;
}

/**
 * Normalizes a single field based on its key.
 */
function normalizeField(key: string, value: unknown): unknown {
  // null → undefined (will be handled by optional or default)
  if (value === null) {
    // Special cases that need specific default values
    if (key === 'rep') return true; // Recurring schedules default to true
    if (BOOLEAN_FIELDS.has(key)) return false; // Booleans default to false
    if (key === 'beg') return getTodayDateString(); // Begin date defaults to today
    return undefined;
  }

  // Handle nested objects (recurse)
  if (typeof value === 'object' && !Array.isArray(value)) {
    return normalizeAIResponse(value);
  }

  // Handle arrays
  if (Array.isArray(value)) {
    if (NUMERIC_ARRAY_FIELDS.has(key)) {
      // Coerce array elements to numbers
      return value.map((item) => coerceToNumber(item));
    }
    // Recurse for arrays of objects
    return value.map((item) => normalizeAIResponse(item));
  }

  // Coerce string → number for numeric fields
  if (NUMBER_FIELDS.has(key) && typeof value === 'string') {
    return coerceToNumber(value);
  }

  // Handle icon field - validate and fallback
  if (key === 'icn' && typeof value === 'string') {
    return normalizeIcon(value);
  }

  // Handle string fields
  if (typeof value === 'string') {
    const trimmed = value.trim();
    // Empty string → undefined for optional fields
    if (trimmed === '' && OPTIONAL_STRING_FIELDS.has(key)) {
      return undefined;
    }
    // Empty beg → today's date
    if (trimmed === '' && key === 'beg') {
      return getTodayDateString();
    }
    return trimmed;
  }

  return value;
}

/**
 * Coerces a value to a number if it's a string.
 */
function coerceToNumber(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    const num = Number(trimmed);
    return isNaN(num) ? value : num;
  }
  return value;
}

/**
 * Validates and normalizes icon name, falling back to default if invalid.
 */
function normalizeIcon(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return DEFAULT_ICON;

  // Custom icon references pass through unchanged
  if (trimmed.startsWith('custom:')) {
    return trimmed;
  }

  // Check if it's a valid icon (case-insensitive)
  const lowerValue = trimmed.toLowerCase();
  const validIcon = iconEnumValues.find(
    (icon) => icon.toLowerCase() === lowerValue
  );

  if (validIcon) {
    return validIcon;
  }

  // Fallback to default for invalid icons
  console.warn(`Invalid icon "${trimmed}" - using default "${DEFAULT_ICON}"`);
  return DEFAULT_ICON;
}

/**
 * Gets today's date as YYYY-MM-DD string.
 */
function getTodayDateString(): string {
  return new Date().toISOString().split('T')[0];
}
