import {
  ItemEvent,
  GridItemEvent,
  Category,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { PeriodType } from '../components/charts/PeriodSelector';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';

/**
 * DATE RANGE CONVENTION
 *
 * This module uses a consistent "noon convention" for all date ranges:
 *
 * INTERNAL REPRESENTATION:
 * - All dates are set to 12:00 PM (noon) UTC using DateUtils.toDateAtNoon()
 * - Start dates: Inclusive (e.g., Oct 19 at noon)
 * - End dates: Exclusive (e.g., Oct 26 at noon - not part of the period)
 *
 * DISPLAY REPRESENTATION:
 * - formatDateRange() subtracts 1 day from the end date for display
 * - This shows the last day that's actually included in the period
 * - Example: Internal "Oct 19 noon to Oct 26 noon" displays as "Oct 19 - Oct 25"
 *
 * WHY NOON INSTEAD OF MIDNIGHT?
 * 1. Timezone safety: Noon never crosses DST boundaries (which occur at 2am)
 * 2. Consistency: All dates in the app (events, schedules) use noon
 * 3. Simplicity: Avoids confusion between "end of day" (11:59:59 PM) vs "start of next day" (12:00 AM)
 *
 * DATE COMPARISONS:
 * All date range filtering uses: event.payOn >= startDate && event.payOn < endDate
 * - This works correctly because events also use the noon convention
 * - The exclusive end ensures no overlap between adjacent periods
 *
 * EXAMPLE:
 * Week 1 internal: Oct 19 (noon) to Oct 26 (noon) — exclusive end
 * Week 1 display:  "Oct 19 - Oct 25"
 * Week 2 internal: Oct 26 (noon) to Nov 2 (noon) — exclusive end
 * Week 2 display:  "Oct 26 - Nov 1"
 *
 * Event on Oct 26 at noon: Falls in Week 2 only (since Oct 26 noon >= Oct 26 noon is true,
 *                          but Oct 26 noon < Oct 26 noon is false for Week 1)
 *
 * NO OVERLAP: Each date belongs to exactly one period, both internally and in display.
 */

/**
 * Gets the date range for a given period type and offset.
 *
 * Returns dates using the noon convention (see DATE RANGE CONVENTION above).
 * The returned endDate is exclusive - it represents the start of the next period.
 *
 * @param period - The period type (daily, weekly, monthly, etc.)
 * @param baseDate - The base date to calculate from (defaults to today at noon)
 * @param itemEvents - Item events for pay period calculation (used to find earliest event before first income)
 * @param categories - Categories for determining income events (only needed if incomeDates not provided)
 * @param offset - Number of periods to offset (negative = past, positive = future)
 * @param incomeDates - Optional pre-calculated income dates (sorted). If provided, used directly instead of extracting from itemEvents.
 * @returns Object with startDate (inclusive) and endDate (exclusive)
 */
export function getDateRangeForPeriod(
  period: PeriodType,
  baseDate: Date = DateUtils.toDateAtNoon(new Date()),
  itemEvents?: GridItemEvent[],
  categories?: Category[],
  offset: number = 0,
  incomeDates?: Date[],
): { startDate: Date; endDate: Date } {
  const today = DateUtils.toDateAtNoon(baseDate);

  const startDate = DateUtils.toDateAtNoon(today);
  const endDate = DateUtils.toDateAtNoon(today);

  // Start from logical boundaries based on period type
  switch (period) {
    case 'daily': {
      // Daily starts from today
      const adjustedStart = DateUtils.toDateAtNoon(
        DateUtils.addTime(startDate, offset, TimeUnit.Day),
      );
      const adjustedEnd = DateUtils.toDateAtNoon(
        DateUtils.addTime(adjustedStart, 1, TimeUnit.Day),
      );
      return { startDate: adjustedStart, endDate: adjustedEnd };
    }
    case 'weekly': {
      // Weekly starts from beginning of current week (Sunday)
      const dayOfWeek = startDate.getDay();
      const adjustedStart = DateUtils.toDateAtNoon(
        DateUtils.addTime(startDate, -dayOfWeek + offset * 7, TimeUnit.Day),
      );
      const adjustedEnd = DateUtils.toDateAtNoon(
        DateUtils.addTime(adjustedStart, 7, TimeUnit.Day),
      );
      return { startDate: adjustedStart, endDate: adjustedEnd };
    }
    case 'payperiod':
      {
        // Use pre-calculated income dates if provided, otherwise extract from itemEvents
        let allIncomeDates: Date[];

        if (incomeDates && incomeDates.length > 0) {
          // Use provided income dates directly (already sorted)
          allIncomeDates = incomeDates;
        } else if (itemEvents && categories) {
          // Extract income dates from itemEvents (legacy path)
          const incomeEventsMap = new Map<string, Date>();

          itemEvents
            .filter(
              (event): event is ItemEvent =>
                !('header' in event) || !event.header,
            )
            .filter((event) => {
              const category =
                event.item?.category ||
                categories.find((c) => c.id === event.item?.cat);
              // Only include income events that aren't deleted
              if (category?.typ !== 'I') return false;

              // Check schedule.del (source of truth) - convert display pos to raw pos
              const startPos = event.schedule?.startPos || 1;
              const rawPos = event.pos - startPos + 1;
              if (event.schedule?.del?.includes(rawPos)) return false;

              // Check event status (for history-merged events)
              if (event.sts === ItemEventStatus.Deleted) return false;

              return true;
            })
            .forEach((event) => {
              const date = event.payOn;
              const dateKey = date.toISOString().split('T')[0];
              if (!incomeEventsMap.has(dateKey)) {
                incomeEventsMap.set(dateKey, date);
              }
            });

          allIncomeDates = Array.from(incomeEventsMap.values()).sort(
            (a, b) => a.getTime() - b.getTime(),
          );
        } else {
          allIncomeDates = [];
        }

        if (allIncomeDates.length === 0) {
          // No income events, default to monthly periods
          startDate.setDate(startDate.getDate() + offset * 30);
          endDate.setDate(endDate.getDate() + offset * 30 + 30);
        } else {
          // Find the current period (the period that contains today)
          // A period starts at income date i and ends at income date i+1
          let currentPeriodIndex = -1;
          for (let i = allIncomeDates.length - 1; i >= 0; i--) {
            const periodStart = allIncomeDates[i];
            const periodEnd =
              i + 1 < allIncomeDates.length
                ? allIncomeDates[i + 1]
                : new Date(8640000000000000); // Max date if this is the last period

            // Check if today falls within this period [start, end)
            if (today >= periodStart && today < periodEnd) {
              currentPeriodIndex = i;
              break;
            }
          }

          // If today is before all income dates, we're in a "period -1" (before the first income)
          if (currentPeriodIndex === -1 && today < allIncomeDates[0]) {
            // Calculate the period length from first two income dates (for navigation)
            const avgDays =
              allIncomeDates.length > 1
                ? (allIncomeDates[1].getTime() - allIncomeDates[0].getTime()) /
                  (24 * 60 * 60 * 1000)
                : 14; // Default to 14 days (bi-weekly)

            // Find the earliest event date before the first income
            // This ensures events that occurred before today are included
            const eventsBeforeFirstIncome = (itemEvents ?? [])
              .filter((e): e is ItemEvent => !('header' in e) || !e.header)
              .filter((e) => e.payOn < allIncomeDates[0])
              .map((e) => e.payOn);

            // Synthetic period starts from the earlier of:
            // 1. Today (for forward-looking periods)
            // 2. Earliest event before first income (from itemEvents, which includes history)
            // Note: itemEvents already contains history events via ItemEventCalculator,
            // so no need for arbitrary lookback - just use actual events
            const earliestEventDate =
              eventsBeforeFirstIncome.length > 0
                ? eventsBeforeFirstIncome.reduce((min, d) =>
                    d < min ? d : min,
                  )
                : today; // No events before first income, start from today
            const syntheticStart =
              earliestEventDate < today ? earliestEventDate : today;

            // Treat this as "period -1" - before the first income period
            currentPeriodIndex = -1;

            // Apply offset from this virtual period -1
            const targetIndex = currentPeriodIndex + offset;

            if (targetIndex <= -1) {
              // Stay in the synthetic period - no backwards navigation past it
              // The synthetic period contains ALL events before the first income
              startDate.setTime(syntheticStart.getTime());
              endDate.setTime(allIncomeDates[0].getTime());
              return { startDate, endDate };
            } else if (
              targetIndex >= 0 &&
              targetIndex < allIncomeDates.length
            ) {
              // Navigated forward into a real period
              startDate.setTime(allIncomeDates[targetIndex].getTime());

              if (targetIndex + 1 < allIncomeDates.length) {
                endDate.setTime(allIncomeDates[targetIndex + 1].getTime());
              } else {
                // Last period - estimate end date
                const adjustedEnd = DateUtils.toDateAtNoon(
                  DateUtils.addTime(
                    startDate,
                    Math.round(avgDays),
                    TimeUnit.Day,
                  ),
                );
                endDate.setTime(adjustedEnd.getTime());
              }
              return { startDate, endDate };
            } else {
              // targetIndex >= allIncomeDates.length - navigated way into the future
              const periodsAfterLast =
                targetIndex - (allIncomeDates.length - 1);
              const lastIncomeDate = allIncomeDates[allIncomeDates.length - 1];
              const adjustedStart = DateUtils.toDateAtNoon(
                DateUtils.addTime(
                  lastIncomeDate,
                  (periodsAfterLast - 1) * Math.round(avgDays),
                  TimeUnit.Day,
                ),
              );
              const adjustedEnd = DateUtils.toDateAtNoon(
                DateUtils.addTime(
                  adjustedStart,
                  Math.round(avgDays),
                  TimeUnit.Day,
                ),
              );
              startDate.setTime(adjustedStart.getTime());
              endDate.setTime(adjustedEnd.getTime());
              return { startDate, endDate };
            }
          }
          // If today is after all defined periods, use the last period
          if (currentPeriodIndex === -1) {
            currentPeriodIndex = allIncomeDates.length - 1;
          }

          // Apply offset
          const targetIndex = currentPeriodIndex + offset;

          if (targetIndex >= 0 && targetIndex < allIncomeDates.length) {
            // Set start date to the income date
            startDate.setTime(allIncomeDates[targetIndex].getTime());

            // Set end date to the next income date (exclusive)
            if (targetIndex + 1 < allIncomeDates.length) {
              endDate.setTime(allIncomeDates[targetIndex + 1].getTime());
            } else {
              // For the last pay period, estimate based on average period length
              if (allIncomeDates.length > 1) {
                const avgDays =
                  (allIncomeDates[allIncomeDates.length - 1].getTime() -
                    allIncomeDates[0].getTime()) /
                  (allIncomeDates.length - 1) /
                  (24 * 60 * 60 * 1000);
                const adjustedEnd = DateUtils.toDateAtNoon(
                  DateUtils.addTime(
                    startDate,
                    Math.round(avgDays),
                    TimeUnit.Day,
                  ),
                );
                endDate.setTime(adjustedEnd.getTime());
              } else {
                const adjustedEnd = DateUtils.toDateAtNoon(
                  DateUtils.addTime(startDate, 30, TimeUnit.Day),
                );
                endDate.setTime(adjustedEnd.getTime()); // Default to 30 days
              }
            }
          } else if (targetIndex < 0) {
            // Before first income - return "period -1" containing ALL events before first income
            // This is a single synthetic period, not multiple estimated periods
            const firstIncomeDate = allIncomeDates[0];

            // Find the earliest SCHEDULED event date before the first income
            const eventsBeforeFirstIncome = (itemEvents ?? [])
              .filter((e): e is ItemEvent => !('header' in e) || !e.header)
              .filter((e) => e.payOn < firstIncomeDate)
              .map((e) => e.payOn);

            // Period starts from earliest event before first income (from itemEvents,
            // which already includes history via ItemEventCalculator).
            // If no events exist, use today as the start.
            const syntheticStart =
              eventsBeforeFirstIncome.length > 0
                ? eventsBeforeFirstIncome.reduce((min, d) =>
                    d < min ? d : min,
                  )
                : DateUtils.toDateAtNoon(new Date()); // No events, use today

            startDate.setTime(syntheticStart.getTime());
            endDate.setTime(firstIncomeDate.getTime());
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
            const adjustedStart = DateUtils.toDateAtNoon(
              DateUtils.addTime(
                lastIncomeDate,
                (periodsAfterLast - 1) * Math.round(avgDays),
                TimeUnit.Day,
              ),
            );
            const adjustedEnd = DateUtils.toDateAtNoon(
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
      }
      break;
    case 'monthly': {
      // Monthly starts from the 1st of the current month
      const adjustedStart = DateUtils.toDateAtNoon(
        DateUtils.addTime(
          DateUtils.toDateAtNoon(
            `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`,
          ),
          offset,
          TimeUnit.Month,
        ),
      );
      const adjustedEnd = DateUtils.toDateAtNoon(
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

      const quarterStart = DateUtils.toDateAtNoon(
        `${targetYear}-${String(targetQuarter * 3 + 1).padStart(2, '0')}-01`,
      );
      const quarterEnd = DateUtils.toDateAtNoon(
        DateUtils.addTime(quarterStart, 3, TimeUnit.Month),
      );
      return { startDate: quarterStart, endDate: quarterEnd };
    }
    case 'yearly': {
      // Yearly starts from January 1st of the current year
      // Yearly starts from January 1st of the current year
      const yearStart = DateUtils.toDateAtNoon(
        `${today.getFullYear() + offset}-01-01`,
      );
      const yearEnd = DateUtils.toDateAtNoon(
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
  baseDate: Date = DateUtils.toDateAtNoon(new Date()),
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
    const eventDate = event.payOn;
    return eventDate >= startDate && eventDate < endDate;
  });
}

/**
 * Formats a date range for display.
 *
 * Converts internal date ranges (using noon convention with exclusive end dates)
 * into user-friendly display strings.
 *
 * INTERNAL vs DISPLAY:
 * - Internal: startDate (noon, inclusive) to endDate (noon, exclusive)
 * - Display: Shows last day actually included in the period
 *
 * EXAMPLES:
 * - Full year: "2025" (Jan 1 2025 noon to Jan 1 2026 noon)
 * - Quarter: "Q4 2025" (Oct 1 noon to Jan 1 noon)
 * - Month: "Oct 2025" (Oct 1 noon to Nov 1 noon)
 * - Week: "Oct 19 - Oct 25, 2025" (Oct 19 noon to Oct 26 noon)
 * - Custom: "Oct 19 - Nov 2, 2025" (Oct 19 noon to Nov 3 noon)
 *
 * The function subtracts 1 day from the exclusive endDate to show the inclusive
 * last day of the period. This ensures no visual overlap between adjacent periods.
 *
 * @param startDate - Start of the period (inclusive, at noon)
 * @param endDate - End of the period (exclusive, at noon - represents start of next period)
 * @returns Formatted date range string
 */
export function formatDateRange(startDate: Date, endDate: Date): string {
  // Check if this is a full year (Jan 1 to Jan 1 of next year)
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

  // Adjust end date for display (subtract 1 day to show inclusive end date)
  // Since endDate is exclusive (the start of the next period), we subtract 1 day
  // to show the last day that's actually included in this period
  const adjustedEndDate = DateUtils.toDateAtNoon(
    DateUtils.addTime(endDate, -1, TimeUnit.Day),
  );

  // Check if it's a single day
  if (startDate.toDateString() === adjustedEndDate.toDateString()) {
    // Single day - show compact date with 2-digit year
    const month = startDate.getMonth() + 1;
    const day = startDate.getDate();
    const year = startDate.getFullYear().toString().slice(-2);
    return `${month}/${day}/${year}`;
  }

  // For date ranges, use compact format: "11/14-11/27/25"
  const startMonth = startDate.getMonth() + 1;
  const startDay = startDate.getDate();
  const endMonth = adjustedEndDate.getMonth() + 1;
  const endDay = adjustedEndDate.getDate();
  const year = adjustedEndDate.getFullYear().toString().slice(-2);

  return `${startMonth}/${startDay}-${endMonth}/${endDay}/${year}`;
}

export function hasDataInPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
): boolean {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoon(new Date()),
    events,
    categories,
    offset,
  );

  return events.some((event) => {
    const eventDate = event.payOn;
    return eventDate >= startDate && eventDate < endDate;
  });
}

export interface NavigationCheckOptions {
  dataType?: 'all' | 'expenses' | 'unresolved-expenses';
  checkFutureData?: boolean;
}

export function canNavigateToPreviousPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
  _options: NavigationCheckOptions = {},
  dataEvents?: ItemEvent[],
  incomeDates?: Date[],
  earliestHistoryDate?: Date | null,
): boolean {
  const now = new Date();

  // Get the date range for the CURRENT period
  const { startDate: currentPeriodStart } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoon(now),
    events,
    categories,
    offset,
    incomeDates,
  );

  // Get the date range for the PREVIOUS period (offset - 1)
  const { startDate: prevPeriodStart, endDate: prevPeriodEnd } =
    getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoon(now),
      events,
      categories,
      offset - 1,
      incomeDates,
    );

  // If current and previous period have the same start date, we're at the boundary
  // (e.g., synthetic period before first income - can't go back further)
  if (currentPeriodStart.getTime() === prevPeriodStart.getTime()) {
    return false;
  }

  // Hard limit: never go back more than 5 years from Jan 1st of current year
  const currentYear = now.getFullYear();
  const fiveYearsAgo = DateUtils.toDateAtNoon(`${currentYear - 5}-01-01`);
  if (prevPeriodStart < fiveYearsAgo) {
    return false;
  }

  // If earliestHistoryDate is provided (from API), use it as the boundary
  // This is more accurate than checking loaded events since history is lazy-loaded
  if (earliestHistoryDate !== undefined) {
    // If null, there's no history data at all
    if (earliestHistoryDate === null) {
      // Fall back to checking scheduled events only
      const earliestScheduledDate = events
        .filter((event) => event.sts !== ItemEventStatus.Deleted)
        .map((event) => DateUtils.toDateAtNoon(event.payOn).getTime())
        .reduce((min, date) => Math.min(min, date), Infinity);

      if (earliestScheduledDate === Infinity) {
        return false;
      }
      return prevPeriodEnd.getTime() > earliestScheduledDate;
    }

    // Use the earliest of: scheduled events or history date
    const earliestScheduledDate = events
      .filter((event) => event.sts !== ItemEventStatus.Deleted)
      .map((event) => DateUtils.toDateAtNoon(event.payOn).getTime())
      .reduce((min, date) => Math.min(min, date), Infinity);

    const historyTime = DateUtils.toDateAtNoon(earliestHistoryDate).getTime();
    const earliestDataTime =
      earliestScheduledDate === Infinity
        ? historyTime
        : Math.min(earliestScheduledDate, historyTime);

    return prevPeriodEnd.getTime() > earliestDataTime;
  }

  // Legacy path: use dataEvents if provided (for charts that haven't migrated yet)
  const eventsToCheck =
    dataEvents && dataEvents.length > 0 ? dataEvents : events;

  // Find the earliest date that has any data
  const eventDates = eventsToCheck
    .filter((event) => event.sts !== ItemEventStatus.Deleted)
    .map((event) => DateUtils.toDateAtNoon(event.payOn).getTime());

  // If there's no data at all, can't navigate back
  if (eventDates.length === 0) {
    return false;
  }

  const earliestDataTime = Math.min(...eventDates);

  // Allow navigation if the previous period could contain data
  // (previous period's end date is after the earliest data date)
  return prevPeriodEnd.getTime() > earliestDataTime;
}

export function canNavigateToNextPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[],
  options: NavigationCheckOptions = {},
  incomeDates?: Date[],
): boolean {
  const { dataType = 'all', checkFutureData = true } = options;

  // For checking future data, look for any data on or after the next period's start
  if (checkFutureData) {
    const { startDate } = getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoon(new Date()),
      events,
      categories,
      offset + 1,
      incomeDates,
    );

    return events.some((event) => {
      const eventDate = event.payOn;
      if (eventDate < startDate) return false;
      if (event.sts === ItemEventStatus.Deleted) return false;

      // Apply data type filter
      if (dataType === 'expenses' || dataType === 'unresolved-expenses') {
        const category =
          event.item?.category ||
          categories?.find((c) => c.id === event.item?.cat);
        if (category?.typ !== 'E') return false;

        if (
          dataType === 'unresolved-expenses' &&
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
    DateUtils.toDateAtNoon(new Date()),
    events,
    categories,
    offset + 1,
    incomeDates,
  );

  return events.some((event) => {
    const eventDate = event.payOn;
    if (!(eventDate >= startDate && eventDate < endDate)) return false;
    if (event.sts === ItemEventStatus.Deleted) return false;

    // Apply data type filter
    if (dataType === 'expenses' || dataType === 'unresolved-expenses') {
      const category =
        event.item?.category ||
        categories?.find((c) => c.id === event.item?.cat);
      if (category?.typ !== 'E') return false;

      if (
        dataType === 'unresolved-expenses' &&
        event.sts === ItemEventStatus.Paid
      ) {
        return false;
      }
    }

    return true;
  });
}
