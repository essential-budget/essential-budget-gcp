import { Schedule } from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@/core/utils/DateUtils';
import { getOrdinal } from '@/core/utils/IntlUtils';

/**
 * Formats a schedule into a human-readable summary string with currency and event estimates
 */
export const formatScheduleSummary = (
  schedule: Schedule,
  currency: string,
  index: number = 0
): string => {

  if (!schedule) return '';

  const amount = NumberUtils.formatCurrency(schedule.amt, currency);

  // One-time occurrence
  if (schedule.on) {
    const date = DateUtils.formatDate(schedule.on.toDate());
    const eventText = ' (1 event)';
    return `One-time on ${date}: ${amount}${eventText}`;
  }

  // Recurring schedules
  if (schedule.rep) {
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
        const eventsPerYear = Math.round((52 / interval) * schedule.dys.length);
        const eventEstimate = ` (${eventsPerYear} events/year)`;
        return `${intervalText} on ${days}: ${amount}${eventEstimate}`;
      }
      
      const eventsPerYear = Math.round(52 / interval);
      const eventEstimate = ` (${eventsPerYear} events/year)`;
      return `${intervalText}: ${amount}${eventEstimate}`;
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
            if (date === 31) return 'last day';
            return `the ${getOrdinal(date)}`;
          })
          .join(', ');
        const eventsPerYear = Math.round((12 / interval) * schedule.dts.length);
        const eventEstimate = ` (${eventsPerYear} events/year)`;
        return `${intervalText} on ${dates}: ${amount}${eventEstimate}`;
      }
      
      const eventsPerYear = Math.round(12 / interval);
      const eventEstimate = ` (${eventsPerYear} events/year)`;
      return `${intervalText}: ${amount}${eventEstimate}`;
    }
  }

  // Fallback for unclear schedule
  return `Schedule ${index + 1}: ${amount}`;
};

