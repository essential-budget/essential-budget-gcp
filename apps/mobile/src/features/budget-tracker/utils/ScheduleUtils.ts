import { Schedule } from '@my-eb-app/shared/types/budget-tracker';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils, type DateFormatType } from '@my-eb-app/shared';
import { getOrdinal } from '@/core/utils/IntlUtils';

/**
 * Calculates the actual number of events for a schedule
 */
const calculateScheduleEventCount = (schedule: Schedule): number => {
  if (!schedule.rep || !schedule.beg) return 0;

  const start = schedule.beg;
  const end = schedule.end ? schedule.end : null;
  const everyCount = schedule.evy || 1;

  // If no end date, return 0 (will show events/year instead)
  if (!end) return 0;

  if (schedule.weekly) {
    // For weekly schedules
    const selectedDays = schedule.dys || [];
    if (selectedDays.length === 0) return 0;

    let count = 0;
    // Ensure we work with normalized dates
    const currentDate = new Date(DateUtils.toDateAtNoon(start));
    let weekCounter = 0;

    while (currentDate <= end) {
      // getDay() returns 0 for Sunday, 1-6 for Mon-Sat
      // We need 1-7 where 1 is Sunday, 2 is Monday, etc.
      const dayOfWeek = currentDate.getDay() + 1;

      // Check if we're in an active week (based on everyCount)
      if (weekCounter % everyCount === 0) {
        // Check if this day is selected
        if (selectedDays.includes(dayOfWeek)) {
          count++;
        }
      }

      // Move to next day
      currentDate.setDate(currentDate.getDate() + 1);

      // Check if we've moved to a new week (Sunday)
      if (currentDate.getDay() === 0) {
        weekCounter++;
      }
    }

    return count;
  } else {
    // For monthly schedules
    const selectedDates = schedule.dts || [];
    if (selectedDates.length === 0) return 0;

    let count = 0;
    // Ensure we work with normalized dates
    const currentDate = new Date(DateUtils.toDateAtNoon(start));

    while (currentDate <= end) {
      const year = currentDate.getFullYear();
      const month = currentDate.getMonth();

      // Check each selected date in this month
      for (const dayOfMonth of selectedDates) {
        // Create base date at noon UTC to avoid timezone issues
        const monthBaseDate = DateUtils.toDateAtNoon(
          `${year}-${String(month + 1).padStart(2, '0')}-01`,
        );
        const eventDate = DateUtils.setDayOfMonth(monthBaseDate, dayOfMonth);

        // Check if this date is valid and within range
        if (
          eventDate.getMonth() === month &&
          eventDate >= start &&
          eventDate <= end
        ) {
          count++;
        }
      }

      // Move to next occurrence period
      currentDate.setMonth(currentDate.getMonth() + everyCount);
    }

    return count;
  }
};

/**
 * Ensures a date value is valid for formatting.
 * Dates should already be normalized at the API layer (EntityStateStore),
 * but this provides a defensive fallback.
 */
const ensureValidDate = (value: unknown): Date | null => {
  if (!value) return null;

  // Already a valid Date (expected case after normalization)
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }

  // Fallback: parse string/number if somehow not normalized
  try {
    const date =
      value instanceof Date ? value : new Date(value as string | number);
    return isNaN(date.getTime()) ? null : DateUtils.toDateAtNoon(date);
  } catch {
    return null;
  }
};

/**
 * Formats a schedule into a human-readable summary string with currency and event estimates.
 *
 * `dateFormat` comes from the user's Date Format setting via
 * `useDateFormatContext()`. It is a parameter rather than a hook call because
 * this is a plain utility, not a component. Omitting it falls back to the
 * 'medium' default inside `formatDate`, which is what every caller used to do
 * and is what made the setting look ignored (D-014).
 */
export const formatScheduleSummary = (
  schedule: Schedule,
  currency: string,
  index: number = 0,
  dateFormat?: DateFormatType,
): string => {
  if (!schedule) return '';

  const amount = NumberUtils.formatCurrency(schedule.amt, currency);

  // One-time occurrence
  if (schedule.on) {
    const validDate = ensureValidDate(schedule.on);
    if (!validDate) {
      return `Schedule ${index + 1}: ${amount}`;
    }
    const date = DateUtils.formatDate(validDate, dateFormat);
    return `${amount} on ${date}`;
  }

  // Recurring schedules
  if (schedule.rep) {
    // Format date range
    let dateRange = '';
    if (schedule.beg) {
      const validBegDate = ensureValidDate(schedule.beg);
      if (validBegDate) {
        const startDate = DateUtils.formatDate(validBegDate, dateFormat);
        if (schedule.hasEnd && schedule.end) {
          const validEndDate = ensureValidDate(schedule.end);
          if (validEndDate) {
            const endDate = DateUtils.formatDate(validEndDate, dateFormat);
            dateRange = ` from ${startDate} to ${endDate}`;
          } else {
            dateRange = ` starting ${startDate}`;
          }
        } else {
          dateRange = ` starting ${startDate}`;
        }
      }
    }

    if (schedule.weekly) {
      // Weekly schedule
      const interval = schedule.evy || 1;

      // Map common intervals to their names
      let intervalText: string;
      switch (interval) {
        case 1:
          intervalText = 'Weekly';
          break;
        case 2:
          intervalText = 'Bi-weekly';
          break;
        default:
          intervalText = `Every ${interval} weeks`;
      }

      if (schedule.dys && schedule.dys.length > 0) {
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const days = schedule.dys.map((day) => dayNames[day - 1]).join(', ');

        // Calculate events
        let eventInfo = '';
        if (schedule.hasEnd && schedule.end) {
          const actualEvents = calculateScheduleEventCount(schedule);
          eventInfo = ` (${actualEvents} ${actualEvents === 1 ? 'event' : 'events'})`;
        } else {
          const eventsPerYear = Math.round(
            (52 / interval) * schedule.dys.length,
          );
          eventInfo = ` (${eventsPerYear}/year)`;
        }

        return `${amount} ${intervalText} on ${days}${dateRange}${eventInfo}`;
      }

      // Calculate events for generic weekly
      let eventInfo = '';
      if (schedule.hasEnd && schedule.end) {
        const actualEvents = calculateScheduleEventCount(schedule);
        eventInfo = ` (${actualEvents} ${actualEvents === 1 ? 'event' : 'events'})`;
      } else {
        const eventsPerYear = Math.round(52 / interval);
        eventInfo = ` (${eventsPerYear}/year)`;
      }

      return `${amount} ${intervalText}${dateRange}${eventInfo}`;
    } else {
      // Monthly schedule
      const interval = schedule.evy || 1;

      // Map common intervals to their names
      let intervalText: string;
      switch (interval) {
        case 1:
          intervalText = 'Monthly';
          break;
        case 3:
          intervalText = 'Quarterly';
          break;
        case 6:
          intervalText = 'Semi-annually';
          break;
        case 12:
          intervalText = 'Annually';
          break;
        default:
          intervalText = `Every ${interval} months`;
      }

      if (schedule.dts && schedule.dts.length > 0) {
        const dates = schedule.dts
          .map((date) => {
            if (DateUtils.isLastDayIndicator(date)) return 'Last';
            return getOrdinal(date);
          })
          .join(', ');

        // Calculate events
        let eventInfo = '';
        if (schedule.hasEnd && schedule.end) {
          const actualEvents = calculateScheduleEventCount(schedule);
          eventInfo = ` (${actualEvents} ${actualEvents === 1 ? 'event' : 'events'})`;
        } else {
          const eventsPerYear = Math.round(
            (12 / interval) * schedule.dts.length,
          );
          eventInfo = ` (${eventsPerYear}/year)`;
        }

        return `${amount} ${intervalText} on ${dates}${dateRange}${eventInfo}`;
      }

      // Calculate events for generic monthly
      let eventInfo = '';
      if (schedule.hasEnd && schedule.end) {
        const actualEvents = calculateScheduleEventCount(schedule);
        eventInfo = ` (${actualEvents} ${actualEvents === 1 ? 'event' : 'events'})`;
      } else {
        const eventsPerYear = Math.round(12 / interval);
        eventInfo = ` (${eventsPerYear}/year)`;
      }

      return `${amount} ${intervalText}${dateRange}${eventInfo}`;
    }
  }

  // Fallback for unclear schedule
  return `Schedule ${index + 1}: ${amount}`;
};
