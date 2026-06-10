/**
 * ScheduleFormatUtils
 *
 * Shared utilities for formatting schedule patterns.
 * Single Responsibility: Format schedule frequency/pattern text.
 */

/**
 * Get ordinal suffix for day number (1st, 2nd, 3rd, etc.)
 */
function getOrdinalSuffix(day: number): string {
  if (day >= 11 && day <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

/**
 * Formats schedule fields into human-readable pattern text
 * Used by backend for AI prompts and can be used by frontend for display
 *
 * @param isRepeating - Whether the schedule repeats
 * @param frequency - 'daily', 'weekly', 'monthly', 'yearly'
 * @param dayOfMonth - Day of month for monthly schedules (32 = last day)
 * @param dayOfWeek - Day of week for weekly schedules (0-6, Sunday=0)
 * @param interval - Repeat interval (e.g., 2 for "every 2 weeks")
 * @returns Human-readable schedule pattern (e.g., "Monthly on 15th")
 */
export function formatSchedulePattern(
  isRepeating: boolean,
  frequency: string | null,
  dayOfMonth: number | null,
  dayOfWeek: number | null,
  interval: number | null,
): string {
  if (!isRepeating) {
    return 'One-time';
  }

  const freq = frequency || 'monthly';
  const intervalValue = interval || 1;

  const dayNames = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
  ];

  switch (freq) {
    case 'daily':
      return intervalValue === 1 ? 'Daily' : `Every ${intervalValue} days`;

    case 'weekly': {
      const dayName = dayOfWeek !== null ? dayNames[dayOfWeek] : '';
      return intervalValue === 1
        ? `Weekly${dayName ? ` on ${dayName}` : ''}`
        : `Every ${intervalValue} weeks${dayName ? ` on ${dayName}` : ''}`;
    }

    case 'monthly': {
      const day =
        dayOfMonth === 32
          ? 'last day'
          : dayOfMonth
            ? `${dayOfMonth}${getOrdinalSuffix(dayOfMonth)}`
            : '1st';
      return intervalValue === 1
        ? `Monthly on ${day}`
        : `Every ${intervalValue} months on ${day}`;
    }

    case 'yearly':
      return intervalValue === 1 ? 'Yearly' : `Every ${intervalValue} years`;

    default:
      return 'Recurring';
  }
}
