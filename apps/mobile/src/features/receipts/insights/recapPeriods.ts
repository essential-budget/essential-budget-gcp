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

/** Two-digit-padded 'YYYY-MM' for the last COMPLETED month before `now`. */
export function lastCompletedMonthKey(now: Date): string {
  const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  firstOfThisMonth.setDate(0); // rolls back to the last day of the prior month
  const y = firstOfThisMonth.getFullYear();
  const m = String(firstOfThisMonth.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * The year to feature in the dashboard's Year-in-Receipts entry. In January the
 * flagship is the year that just ended (the annual edition); the rest of the
 * year previews the current year (Plan 2 section 3.3 "previewable mid-year").
 */
export function featuredYearKey(now: Date): string {
  return now.getMonth() === 0
    ? String(now.getFullYear() - 1)
    : String(now.getFullYear());
}
