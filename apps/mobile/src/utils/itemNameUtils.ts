import { getOrdinal } from '@/core/utils/IntlUtils';
/**
 * Utility functions for parsing and formatting item names with index numbers
 */

/**
 * Parses an item name to extract the base name and optional index number
 * @param displayName - The full display name, e.g., "Food (1)"
 * @returns Object with name and optional number
 */
export function parseItemName(displayName: string): {
  name: string;
  number?: string;
} {
  // Regular expression to match name with parenthetical number
  // e.g., "Food (1)" -> ["Food", "1"]
  const match = displayName.match(/^(.+?)\s*\((\d+)\)$/);

  if (match) {
    const [, name, number] = match;
    return { name: name.trim(), number };
  }

  // If no parenthetical number, return the name as is
  return { name: displayName };
}

/**
 * Formats an item name by stripping the parenthetical number if present
 * @param displayName - The full display name, e.g., "Food (1)"
 * @returns The name without the parenthetical number
 */
export function stripItemNumber(displayName: string): string {
  return parseItemName(displayName).name;
}

/**
 * Formats period days into full words (e.g., "2 weeks", "1 month")
 * @param days - Number of days in the period
 * @returns Formatted period string with full unit names
 */
export function formatPeriodLong(days: number): string {
  // Years (365 days, allow ±3 days tolerance)
  const years = Math.round(days / 365);
  if (years >= 1 && Math.abs(days - years * 365) <= 3) {
    return `${years} ${years === 1 ? 'year' : 'years'}`;
  }

  // Quarters (~91 days, allow ±4 days tolerance)
  const quarters = Math.round(days / 91);
  if (quarters >= 1 && Math.abs(days - quarters * 91) <= 4) {
    return `${quarters} ${quarters === 1 ? 'quarter' : 'quarters'}`;
  }

  // Months (~30 days, allow ±2 days tolerance)
  const months = Math.round(days / 30);
  if (months >= 1 && Math.abs(days - months * 30) <= 2) {
    return `${months} ${months === 1 ? 'month' : 'months'}`;
  }

  // Weeks (exactly 7 days)
  if (days % 7 === 0) {
    const weeks = days / 7;
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  }

  // Default to days
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * The occurrence badge's words. A "#1" pill read as a rank and said nothing
 * about what it counted (audit P2-8); the occurrence is an ordinal now.
 * @param number - Optional occurrence number (e.g., "1", "2")
 * @param periodDays - Optional number of days in the period
 * @returns Badge text like "1st", "1st 2 weeks", "2 weeks", or empty string
 */
/** "1" -> "1st"; anything that is not a whole number is shown as given. */
export function formatOccurrence(position: string | number): string {
  const n = typeof position === 'number' ? position : Number(position);
  return Number.isInteger(n) && n > 0 ? getOrdinal(n) : String(position);
}

export function formatBadgeText(number?: string, periodDays?: number): string {
  const hasPeriod = periodDays && periodDays > 1;

  if (number) {
    const ordinal = formatOccurrence(number);
    if (hasPeriod) {
      return `${ordinal} ${formatPeriodLong(periodDays)}`;
    }
    return ordinal;
  }

  if (hasPeriod) {
    return formatPeriodLong(periodDays);
  }

  return '';
}
