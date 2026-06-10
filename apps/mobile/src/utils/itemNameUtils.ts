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
 * Formats period days into appropriate unit (d, w, m, q, y)
 * @param days - Number of days in the period
 * @returns Formatted period string, e.g., "2w", "1m", "1q", "1y"
 */
export function formatPeriod(days: number): string {
  // Years (365 days, allow ±3 days tolerance)
  const years = Math.round(days / 365);
  if (years >= 1 && Math.abs(days - years * 365) <= 3) {
    return `${years}y`;
  }

  // Quarters (~91 days, allow ±4 days tolerance)
  const quarters = Math.round(days / 91);
  if (quarters >= 1 && Math.abs(days - quarters * 91) <= 4) {
    return `${quarters}q`;
  }

  // Months (~30 days, allow ±2 days tolerance)
  const months = Math.round(days / 30);
  if (months >= 1 && Math.abs(days - months * 30) <= 2) {
    return `${months}m`;
  }

  // Weeks (exactly 7 days)
  if (days % 7 === 0) {
    return `${days / 7}w`;
  }

  // Default to days
  return `${days}d`;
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
 * Builds badge text combining position number and period
 * @param number - Optional position number (e.g., "1", "2")
 * @param periodDays - Optional number of days in the period
 * @returns Badge text like "#1", "#1 2w", "2w", or empty string
 */
export function formatBadgeText(number?: string, periodDays?: number): string {
  const hasPeriod = periodDays && periodDays > 1;

  if (number) {
    if (hasPeriod) {
      return `#${number} ${formatPeriod(periodDays)}`;
    }
    return `#${number}`;
  }

  if (hasPeriod) {
    return formatPeriod(periodDays);
  }

  return '';
}
