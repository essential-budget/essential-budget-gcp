/**
 * Recap period helpers (Plan 2, Phase 2.0c). Pure functions over an injected
 * `now`, so the "which month/year do we feature" logic is testable and free of
 * scattered `new Date()` calls. Recaps are about whole calendar periods, so a
 * plain local-calendar Date is the right granularity here (no schedule math).
 */

import type { RecapPeriod } from '@my-eb-app/shared/schemas/budget-tracker';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** Human label for a recap, e.g. 'May 2025' (month) or '2025' (year). */
export function recapPeriodLabel(period: RecapPeriod, key: string): string {
  if (period === 'year') return key;
  const [y, m] = key.split('-');
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS[idx]} ${y}` : key;
}

/** Short title for the deck cover, e.g. 'Your May 2025 in Receipts'. */
export function recapTitle(period: RecapPeriod, key: string): string {
  return `Your ${recapPeriodLabel(period, key)} in Receipts`;
}

/** 'YYYY-MM' for the month `offset` months from `now` (offset <= 0 = past). */
export function monthKeyAtOffset(now: Date, offset: number): string {
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 'YYYY' for the year `offset` years from `now` (offset <= 0 = past). */
export function yearKeyAtOffset(now: Date, offset: number): string {
  return String(now.getFullYear() + offset);
}
