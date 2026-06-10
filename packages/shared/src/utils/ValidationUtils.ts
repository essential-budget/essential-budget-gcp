/**
 * Validation utilities for common data formats.
 * These are lightweight runtime validators that don't require Zod parsing overhead.
 */

/**
 * UUID v4 regex pattern (case-insensitive)
 * Matches: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx where x is hex digit
 */
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check if a string is a valid UUID format.
 * @param value - The string to validate
 * @returns true if the string is a valid UUID, false otherwise
 *
 * @example
 * isValidUuid('550e8400-e29b-41d4-a716-446655440000') // true
 * isValidUuid('not-a-uuid') // false
 * isValidUuid('') // false
 */
export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Check if all strings in an array are valid UUIDs.
 * @param values - Array of strings to validate
 * @returns true if all strings are valid UUIDs, false otherwise
 *
 * @example
 * areValidUuids(['550e8400-e29b-41d4-a716-446655440000']) // true
 * areValidUuids(['valid-uuid', 'not-a-uuid']) // false
 * areValidUuids([]) // true (empty array is valid)
 */
export function areValidUuids(values: string[]): boolean {
  return values.every(isValidUuid);
}
