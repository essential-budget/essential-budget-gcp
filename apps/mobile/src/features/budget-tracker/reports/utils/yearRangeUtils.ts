/**
 * Year range utilities for the resolved history cache.
 * These functions handle year calculation from date ranges with proper timezone handling.
 */

import { DateUtils } from '@my-eb-app/shared';

/**
 * Get all calendar years that a date range spans.
 * Uses DateUtils.toDateAtNoon() to convert to local timezone before extracting year.
 *
 * @param startDate - Start of the period (inclusive)
 * @param endDate - End of the period (exclusive)
 * @returns Array of years, sorted ascending (e.g., [2025, 2026])
 *
 * @example
 * // Single year period
 * getYearsForDateRange(new Date('2025-03-01'), new Date('2025-04-01')); // [2025]
 *
 * // Year-spanning period
 * getYearsForDateRange(new Date('2025-12-28'), new Date('2026-01-04')); // [2025, 2026]
 */
export function getYearsForDateRange(startDate: Date, endDate: Date): number[] {
  // Convert to local timezone before extracting year
  const startYear = DateUtils.toDateAtNoon(startDate).getFullYear();

  // End date is exclusive, so subtract 1 day to get the actual last day
  const lastInclusiveDate = new Date(endDate);
  lastInclusiveDate.setDate(lastInclusiveDate.getDate() - 1);
  const endYear = DateUtils.toDateAtNoon(lastInclusiveDate).getFullYear();

  const years: number[] = [];
  for (let y = startYear; y <= endYear; y++) {
    years.push(y);
  }
  return years;
}

/**
 * Format year(s) for display in loading message.
 *
 * @example
 * formatYearsForDisplay([2025]); // "2025"
 * formatYearsForDisplay([2025, 2026]); // "2025-2026"
 */
export function formatYearsForDisplay(years: number[]): string {
  if (years.length === 0) return '';
  if (years.length === 1) return String(years[0]);

  const sorted = [...years].sort((a, b) => a - b);
  return `${sorted[0]}-${sorted[sorted.length - 1]}`;
}

/**
 * Check if a date falls within a date range.
 * Uses DateUtils.toDateAtNoon() to normalize all dates to local timezone noon
 * before comparison. This prevents timezone-related comparison issues.
 *
 * @param date - The date to check (can be UTC from database)
 * @param startDate - Start of the period (inclusive)
 * @param endDate - End of the period (exclusive)
 */
export function isDateInRange(date: Date, startDate: Date, endDate: Date): boolean {
  // Normalize all dates to local timezone noon for consistent comparison
  const normalizedDate = DateUtils.toDateAtNoon(date).getTime();
  const normalizedStart = DateUtils.toDateAtNoon(startDate).getTime();
  const normalizedEnd = DateUtils.toDateAtNoon(endDate).getTime();
  return normalizedDate >= normalizedStart && normalizedDate < normalizedEnd;
}

/**
 * Get the year from a history item's resolution timestamp (created_at).
 * Converts UTC to local timezone before extracting year.
 *
 * @param createdAt - The created_at timestamp from history item (UTC)
 * @returns The year in user's local timezone, or null if invalid
 */
export function getYearFromCreatedAt(
  createdAt: string | Date | null | undefined,
): number | null {
  if (!createdAt) return null;
  try {
    return DateUtils.toDateAtNoon(createdAt).getFullYear();
  } catch {
    return null;
  }
}
