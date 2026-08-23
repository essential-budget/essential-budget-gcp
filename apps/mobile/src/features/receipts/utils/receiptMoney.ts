/**
 * Shared receipt money formatting. All receipt amounts are integer minor
 * units (cents); display conversion goes through NumberUtils only.
 */

import { NumberUtils } from '@/core/utils/NumberUtils';

export function formatCents(
  cents: number | undefined,
  currency = 'USD',
  /** What an absent amount reads as: a dash in a table cell, a word in a labelled field. */
  empty = '-',
): string {
  if (cents === undefined) return empty;
  return NumberUtils.formatCurrency(cents, currency);
}

// Seed an editable price field from cents. Conversion goes through NumberUtils
// (no ad-hoc /100); toFixed pins the currency's decimal places so the field
// shows trailing zeros (e.g. "4.30"). Shared by the line-items editor controls.
export function centsToDollars(cents: number, currency = 'USD'): string {
  return NumberUtils.currencyToMajorUnits(cents, currency).toFixed(
    NumberUtils.getDecimalPlaces(currency),
  );
}

// Parse an edited price back to cents. Tolerant (empty/garbage -> 0, unsigned)
// like the old editor, but the dollars->cents math runs through NumberUtils.
export function dollarsToCents(value: string, currency = 'USD'): number {
  try {
    return Math.abs(NumberUtils.currencyToMinorUnits(value || '0', currency));
  } catch {
    return 0;
  }
}
