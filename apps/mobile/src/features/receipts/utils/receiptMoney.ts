/**
 * Shared receipt money formatting. All receipt amounts are integer minor
 * units (cents); display conversion goes through NumberUtils only.
 */

import { NumberUtils } from '@/core/utils/NumberUtils';

export function formatCents(
  cents: number | undefined,
  currency = 'USD',
): string {
  if (cents === undefined) return '-';
  return NumberUtils.formatCurrency(cents, currency);
}
