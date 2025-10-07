import {
  ItemEvent,
  Category,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { PeriodType } from '../components/charts/PeriodSelector';
import { DateUtils, TimeUnit } from '@/core/utils/DateUtils';

export function getDateRangeForPeriod(
  period: PeriodType,
  baseDate: Date = DateUtils.toDateAtNoonUTC(new Date()),
  itemEvents?: ItemEvent[],
  categories?: Category[],
  offset: number = 0,
): { startDate: Date; endDate: Date } {
  const today = DateUtils.toDateAtNoonUTC(baseDate);

  const startDate = DateUtils.toDateAtNoonUTC(today);
  const endDate = DateUtils.toDateAtNoonUTC(today);

  // Start from logical boundaries based on period type
  switch (period) {
    case 'daily': {
      // Daily starts from today
      const adjustedStart = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(startDate, offset, TimeUnit.Day),
      );
      const adjustedEnd = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(adjustedStart, 1, TimeUnit.Day),
      );
      return { startDate: adjustedStart, endDate: adjustedEnd };
    }
    case 'weekly': {
      // Weekly starts from beginning of current week (Sunday)
      const dayOfWeek = startDate.getDay();
      const adjustedStart = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(startDate, -dayOfWeek + offset * 7, TimeUnit.Day),
      );
      const adjustedEnd = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(adjustedStart, 7, TimeUnit.Day),
      );
      return { startDate: adjustedStart, endDate: adjustedEnd };
    }
    case 'payperiod': {
      // Find unique income dates (group same-day incomes)
      if (itemEvents && categories) {
        const incomeEventsMap = new Map<string, Date>();

        itemEvents
          .filter((event) => {
            const category =
              event.item?.category ||
              categories.find((c) => c.id === event.item?.cat);
            return category?.typ === 'I';
          })
          .forEach((event) => {
            const date = event.dueOn;
            const dateKey = date.toISOString().split('T')[0];
            if (!incomeEventsMap.has(dateKey)) {
              incomeEventsMap.set(dateKey, date);
            }
          });

        const allIncomeDates = Array.from(incomeEventsMap.values()).sort(
          (a, b) => a.getTime() - b.getTime(),
        );

        if (allIncomeDates.length === 0) {
          // No income events, default to monthly periods
          startDate.setDate(startDate.getDate() + offset * 30);
          endDate.setDate(endDate.getDate() + offset * 30 + 30);
        } else {
          // Find the current period (most recent income date <= today)
          let currentPeriodIndex = -1;
          for (let i = allIncomeDates.length - 1; i >= 0; i--) {
            if (allIncomeDates[i] <= today) {
              currentPeriodIndex = i;
              break;
            }
          }

          // If today is before all income dates, start from first income
          if (currentPeriodIndex === -1) {
            currentPeriodIndex = 0;
          }

          // Apply offset
          const targetIndex = currentPeriodIndex + offset;

          if (targetIndex >= 0 && targetIndex < allIncomeDates.length) {
            // Set start date to the income date
            startDate.setTime(allIncomeDates[targetIndex].getTime());
            startDate.setHours(0, 0, 0, 0);

            // Set end date to the next income date (exclusive)
            if (targetIndex + 1 < allIncomeDates.length) {
              endDate.setTime(allIncomeDates[targetIndex + 1].getTime());
              endDate.setHours(0, 0, 0, 0);
            } else {
              // For the last pay period, estimate based on average period length
              if (allIncomeDates.length > 1) {
                const avgDays =
                  (allIncomeDates[allIncomeDates.length - 1].getTime() -
                    allIncomeDates[0].getTime()) /
                  (allIncomeDates.length - 1) /
                  (24 * 60 * 60 * 1000);
                const adjustedEnd = DateUtils.toDateAtNoonUTC(
                  DateUtils.addTime(
                    startDate,
                    Math.round(avgDays),
                    TimeUnit.Day,
                  ),
                );
                endDate.setTime(adjustedEnd.getTime());
              } else {
                const adjustedEnd = DateUtils.toDateAtNoonUTC(
                  DateUtils.addTime(startDate, 30, TimeUnit.Day),
                );
                endDate.setTime(adjustedEnd.getTime()); // Default to 30 days
              }
            }
          } else if (targetIndex < 0) {
            // Before first income - estimate backwards
            const firstIncomeDate = allIncomeDates[0];
            const avgDays =
              allIncomeDates.length > 1
                ? (allIncomeDates[1].getTime() - allIncomeDates[0].getTime()) /
                  (24 * 60 * 60 * 1000)
                : 30;

            const adjustedStart = DateUtils.toDateAtNoonUTC(
              DateUtils.addTime(
                firstIncomeDate,
                targetIndex * Math.round(avgDays),
                TimeUnit.Day,
              ),
            );
            const adjustedEnd = DateUtils.toDateAtNoonUTC(
              DateUtils.addTime(
                adjustedStart,
                Math.round(avgDays),
                TimeUnit.Day,
              ),
            );
            startDate.setTime(adjustedStart.getTime());
            endDate.setTime(adjustedEnd.getTime());
          } else {
            // After last income - estimate forwards
            const lastIncomeDate = allIncomeDates[allIncomeDates.length - 1];
            const avgDays =
              allIncomeDates.length > 1
                ? (allIncomeDates[allIncomeDates.length - 1].getTime() -
                    allIncomeDates[0].getTime()) /
                  (allIncomeDates.length - 1) /
                  (24 * 60 * 60 * 1000)
                : 30;

            const periodsAfterLast = targetIndex - (allIncomeDates.length - 1);
            const adjustedStart = DateUtils.toDateAtNoonUTC(
              DateUtils.addTime(
                lastIncomeDate,
                (periodsAfterLast - 1) * Math.round(avgDays),
                TimeUnit.Day,
              ),
            );
            const adjustedEnd = DateUtils.toDateAtNoonUTC(
              DateUtils.addTime(
                adjustedStart,
                Math.round(avgDays),
                TimeUnit.Day,
              ),
            );
            startDate.setTime(adjustedStart.getTime());
            endDate.setTime(adjustedEnd.getTime());
          }
        }
      } else {
        const adjustedStart = DateUtils.toDateAtNoonUTC(
          DateUtils.addTime(startDate, offset * 30, TimeUnit.Day),
        );
        const adjustedEnd = DateUtils.toDateAtNoonUTC(
          DateUtils.addTime(adjustedStart, 30, TimeUnit.Day),
        );
        startDate.setTime(adjustedStart.getTime());
        endDate.setTime(adjustedEnd.getTime());
      }
      break;
    }
    case 'monthly': {
      // Monthly starts from the 1st of the current month
      const adjustedStart = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(
          DateUtils.toDateAtNoonUTC(
            `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`,
          ),
          offset,
          TimeUnit.Month,
        ),
      );
      const adjustedEnd = DateUtils.toDateAtNoonUTC(
        DateUtils.addTime(adjustedStart, 1, TimeUnit.Month),
      );
      return { startDate: adjustedStart, endDate: adjustedEnd };
    }
    case 'quarterly': {
      // Quarterly starts from the beginning of the current quarter
      const currentQuarter = Math.floor(today.getMonth() / 3);
      const currentYear = today.getFullYear();

      // Calculate the target quarter considering both year and quarter offsets
      let targetQuarter = currentQuarter + offset;
      let targetYear = currentYear;

      // Handle year boundaries
      while (targetQuarter < 0) {
        targetQuarter += 4;
        targetYear--;
      }
      while (targetQuarter >= 4) {
        targetQuarter -= 4;
        targetYear++;
      }

      startDate.setFullYear(targetYear);
      startDate.setMonth(targetQuarter * 3, 1);
      startDate.setHours(0, 0, 0, 0);

      endDate.setFullYear(targetYear);
      endDate.setMonth(targetQuarter * 3 + 3, 1);
      endDate.setHours(0, 0, 0, 0);
      break;
    }
    case 'yearly': {
      // Yearly starts from January 1st of the current year
      // Yearly starts from January 1st of the current year
      const yearStart = DateUtils.toDateAtNoonUTC(
        `${today.getFullYear() + offset}-01-01`,
      );
      const yearEnd = DateUtils.toDateAtNoonUTC(
        `${today.getFullYear() + offset + 1}-01-01`,
      );
      return { startDate: yearStart, endDate: yearEnd };
    }
  }

  return { startDate, endDate };
}

export function filterEventsByPeriod(
  events: ItemEvent[],
  period: PeriodType,
  baseDate: Date = DateUtils.toDateAtNoonUTC(new Date()),
  categories?: Category[],
  offset: number = 0,
): ItemEvent[] {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    baseDate,
    events,
    categories,
    offset,
  );

  return events.filter((event) => {
    const eventDate = event.dueOn;
    return eventDate >= startDate && eventDate < endDate;
  });
}

export function formatDateRange(startDate: Date, endDate: Date): string {
  // Check if this is a full year (Jan 1 to Dec 31)
  const isFullYear =
    startDate.getMonth() === 0 &&
    startDate.getDate() === 1 &&
    endDate.getMonth() === 0 &&
    endDate.getDate() === 1 &&
    endDate.getFullYear() - startDate.getFullYear() === 1;

  if (isFullYear) {
    // For full year periods, just show the year
    return startDate.getFullYear().toString();
  }

  // Check if this is a full quarter (Q1, Q2, Q3, or Q4)
  const isQuarter = startDate.getDate() === 1 && endDate.getDate() === 1;
  const monthDiff =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    endDate.getMonth() -
    startDate.getMonth();

  if (isQuarter && monthDiff === 3) {
    const quarterMap: { [key: number]: string } = {
      0: 'Q1', // Jan
      3: 'Q2', // Apr
      6: 'Q3', // Jul
      9: 'Q4', // Oct
    };
    const quarter = quarterMap[startDate.getMonth()];
    if (quarter) {
      return `${quarter} ${startDate.getFullYear()}`;
    }
  }

  // Check if this is a full month
  if (startDate.getDate() === 1 && endDate.getDate() === 1 && monthDiff === 1) {
    const monthName = startDate.toLocaleDateString('en-US', { month: 'short' });
    return `${monthName} ${startDate.getFullYear()}`;
  }

  // Adjust end date for display (subtract 1ms to show inclusive end date)
  const adjustedEndDate = DateUtils.toDateAtNoonUTC(
    DateUtils.addTime(endDate, -1, TimeUnit.Hour),
  );

  // Check if it's a single day
  if (startDate.toDateString() === adjustedEndDate.toDateString()) {
    // Single day - show full date with year
    return startDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  // For date ranges, always show year only at the end
  const startNoYear = startDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const endWithYear = adjustedEndDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return `${startNoYear} - ${endWithYear}`;
}

export function hasDataInPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
): boolean {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    events,
    categories,
    offset,
  );

  return events.some((event) => {
    const eventDate = event.dueOn;
    return eventDate >= startDate && eventDate < endDate;
  });
}

export interface NavigationCheckOptions {
  dataType?: 'all' | 'expenses' | 'unpaid-expenses';
  checkFutureData?: boolean;
}

export function canNavigateToPreviousPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
  options: NavigationCheckOptions = {},
): boolean {
  const { dataType = 'all' } = options;

  // Allow navigation backwards within reasonable limits regardless of data
  // These limits ensure UI remains navigable even without historical data
  if (period === 'daily' && offset > -365) return true;
  if (period === 'weekly' && offset > -52) return true;
  if (period === 'monthly' && offset > -24) return true;
  if (period === 'quarterly' && offset > -20) return true; // 5 years of quarters
  if (period === 'yearly' && offset > -10) return true; // 10 years back
  if (period === 'payperiod' && offset > -26) return true; // ~1 year of biweekly pay periods

  // For pay periods beyond the limit, check for actual data since they depend on income events
  if (period === 'payperiod' && offset <= -26) {
    const { startDate, endDate } = getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoonUTC(new Date()),
      events,
      categories,
      offset - 1,
    );

    return events.some((event) => {
      const eventDate = event.dueOn;
      if (!(eventDate >= startDate && eventDate < endDate)) return false;
      if (event.sts === ItemEventStatus.Deleted) return false;

      // Apply data type filter
      if (dataType === 'expenses' || dataType === 'unpaid-expenses') {
        const category =
          event.item?.category ||
          categories?.find((c) => c.id === event.item?.cat);
        if (category?.typ !== 'E') return false;

        if (
          dataType === 'unpaid-expenses' &&
          event.sts === ItemEventStatus.Paid
        ) {
          return false;
        }
      }

      return true;
    });
  }

  // Beyond the limits, don't allow navigation
  return false;
}

export function canNavigateToNextPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
  options: NavigationCheckOptions = {},
): boolean {
  const { dataType = 'all', checkFutureData = true } = options;

  // For checking future data, look for any data on or after the next period's start
  if (checkFutureData) {
    const { startDate } = getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoonUTC(new Date()),
      events,
      categories,
      offset + 1,
    );

    return events.some((event) => {
      const eventDate = event.dueOn;
      if (eventDate < startDate) return false;
      if (event.sts === ItemEventStatus.Deleted) return false;

      // Apply data type filter
      if (dataType === 'expenses' || dataType === 'unpaid-expenses') {
        const category =
          event.item?.category ||
          categories?.find((c) => c.id === event.item?.cat);
        if (category?.typ !== 'E') return false;

        if (
          dataType === 'unpaid-expenses' &&
          event.sts === ItemEventStatus.Paid
        ) {
          return false;
        }
      }

      return true;
    });
  }

  // Otherwise check only within the specific period
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    events,
    categories,
    offset + 1,
  );

  return events.some((event) => {
    const eventDate = event.dueOn;
    if (!(eventDate >= startDate && eventDate < endDate)) return false;
    if (event.sts === ItemEventStatus.Deleted) return false;

    // Apply data type filter
    if (dataType === 'expenses' || dataType === 'unpaid-expenses') {
      const category =
        event.item?.category ||
        categories?.find((c) => c.id === event.item?.cat);
      if (category?.typ !== 'E') return false;

      if (
        dataType === 'unpaid-expenses' &&
        event.sts === ItemEventStatus.Paid
      ) {
        return false;
      }
    }

    return true;
  });
}
