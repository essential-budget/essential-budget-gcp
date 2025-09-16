import {
  ItemEvent,
  ItemEventStatus,
  Category,
} from '@/features/budget-tracker/types';
import { PeriodType } from './PeriodSelector';
import { getDateRangeForPeriod } from '../../utils/chartUtils';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@/core/utils/DateUtils';

export interface PeriodEventData {
  date: Date;
  income: number;
  expense: number;
  net: number;
  events: ItemEvent[];
}

export interface AggregatedPeriodData {
  label: string;
  income: number;
  expense: number;
  net: number;
  startDate: Date;
  endDate: Date;
  eventCount: number;
}

/**
 * Gets all events within a period and aggregates them by day
 */
export function getEventsForPeriod(
  itemEvents: ItemEvent[],
  categories: Category[],
  currency: string,
  period: PeriodType,
  offset: number = 0,
): {
  dailyData: Map<string, PeriodEventData>;
  periodStart: Date;
  periodEnd: Date;
} {
  const { startDate: periodStart, endDate: periodEnd } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    itemEvents,
    categories,
    offset,
  );

  const dataMap = new Map<string, PeriodEventData>();

  itemEvents
    .filter((event) => {
      const eventDate = event.dueOn.toDate();
      return (
        event.sts !== ItemEventStatus.Deleted &&
        eventDate >= periodStart &&
        eventDate < periodEnd
      );
    })
    .forEach((event) => {
      const date = event.dueOn.toDate();
      const dateKey = date.toISOString().split('T')[0];

      if (!dataMap.has(dateKey)) {
        dataMap.set(dateKey, {
          date,
          income: 0,
          expense: 0,
          net: 0,
          events: [],
        });
      }

      const dayData = dataMap.get(dateKey)!;
      const category =
        event.item?.category ||
        categories.find((c) => c.id === event.item?.cat);
      const isIncome = category?.typ === 'I';
      const amountInMajorUnits = NumberUtils.currencyToMajorUnits(
        Math.abs(event.amt),
        currency,
      );

      if (isIncome) {
        dayData.income += amountInMajorUnits;
      } else {
        dayData.expense += amountInMajorUnits;
      }
      dayData.net = dayData.income - dayData.expense;
      dayData.events.push(event);
    });

  return { dailyData: dataMap, periodStart, periodEnd };
}

/**
 * Aggregates period data based on the period type
 */
export function aggregatePeriodData(
  dailyData: Map<string, PeriodEventData>,
  periodStart: Date,
  periodEnd: Date,
  period: PeriodType,
): AggregatedPeriodData[] {
  const sortedData = Array.from(dailyData.values()).sort(
    (a, b) => a.date.getTime() - b.date.getTime(),
  );

  switch (period) {
    case 'daily': {
      // For daily view, show the single day even if it has no data
      const dailyResult: AggregatedPeriodData[] = [];

      // Create an entry for the day
      const dayDate = DateUtils.toDateAtNoonUTC(periodStart);

      // Find events for this specific day
      const dayEvents = sortedData.filter((item) => {
        const itemDate = DateUtils.toDateAtNoonUTC(item.date);
        return itemDate.getTime() === dayDate.getTime();
      });

      const dayLabel = dayDate.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
      });

      dailyResult.push({
        label: dayLabel,
        income: dayEvents.reduce((sum, item) => sum + item.income, 0),
        expense: dayEvents.reduce((sum, item) => sum + item.expense, 0),
        net: dayEvents.reduce((sum, item) => sum + item.net, 0),
        startDate: DateUtils.toDateAtNoonUTC(dayDate),
        endDate: DateUtils.toDateAtNoonUTC(dayDate),
        eventCount: dayEvents.reduce(
          (sum, item) => sum + item.events.length,
          0,
        ),
      });

      return dailyResult;
    }

    case 'weekly': {
      // For weekly view, show daily breakdown for the week
      // Include all days even if they have no data (show as zero)
      const dailyData: AggregatedPeriodData[] = [];

      // Create an entry for each day in the week
      for (
        let currentDate = new Date(periodStart);
        currentDate < periodEnd;
        currentDate.setDate(currentDate.getDate() + 1)
      ) {
        const dayDate = DateUtils.toDateAtNoonUTC(currentDate);

        // Find events for this specific day
        const dayEvents = sortedData.filter((item) => {
          const itemDate = DateUtils.toDateAtNoonUTC(item.date);
          return itemDate.getTime() === dayDate.getTime();
        });

        const dayLabel = dayDate.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });

        // Always add the day, even if it has no events (will show as zero)
        dailyData.push({
          label: dayLabel,
          income: dayEvents.reduce((sum, item) => sum + item.income, 0),
          expense: dayEvents.reduce((sum, item) => sum + item.expense, 0),
          net: dayEvents.reduce((sum, item) => sum + item.net, 0),
          startDate: DateUtils.toDateAtNoonUTC(dayDate),
          endDate: DateUtils.toDateAtNoonUTC(dayDate),
          eventCount: dayEvents.reduce(
            (sum, item) => sum + item.events.length,
            0,
          ),
        });
      }

      return dailyData;
    }

    case 'payperiod': {
      // If too many days, break into weeks
      if (sortedData.length > 15) {
        const weekMap = new Map<number, AggregatedPeriodData>();

        sortedData.forEach((item) => {
          const weekNum = Math.floor(
            (item.date.getTime() - periodStart.getTime()) /
              (7 * 24 * 60 * 60 * 1000),
          );
          if (!weekMap.has(weekNum)) {
            const weekStart = new Date(periodStart);
            weekStart.setDate(weekStart.getDate() + weekNum * 7);
            const normalizedWeekStart = DateUtils.toDateAtNoonUTC(weekStart);
            const weekEnd = new Date(normalizedWeekStart);
            weekEnd.setDate(weekEnd.getDate() + 6);
            const normalizedWeekEnd = DateUtils.toDateAtNoonUTC(weekEnd);

            weekMap.set(weekNum, {
              label: `Week ${weekNum + 1}`,
              income: 0,
              expense: 0,
              net: 0,
              startDate: normalizedWeekStart,
              endDate: normalizedWeekEnd,
              eventCount: 0,
            });
          }
          const week = weekMap.get(weekNum)!;
          week.income += item.income;
          week.expense += item.expense;
          week.net += item.net;
          week.eventCount += item.events.length;
        });

        return Array.from(weekMap.values());
      }

      // Return daily breakdown for shorter periods
      return sortedData.map((item) => ({
        label: item.date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }),
        income: item.income,
        expense: item.expense,
        net: item.net,
        startDate: item.date,
        endDate: item.date,
        eventCount: item.events.length,
      }));
    }

    case 'monthly': {
      // For monthly view, show weekly breakdown
      const weeklyData: AggregatedPeriodData[] = [];

      // Create weekly buckets for the entire month
      for (
        let weekStart = new Date(periodStart);
        weekStart < periodEnd;
        weekStart.setDate(weekStart.getDate() + 7)
      ) {
        const normalizedWeekStart = DateUtils.toDateAtNoonUTC(weekStart);
        const weekEnd = new Date(normalizedWeekStart);
        weekEnd.setDate(weekEnd.getDate() + 6);
        const normalizedWeekEnd = DateUtils.toDateAtNoonUTC(weekEnd);

        // Adjust the last week to not exceed the period end
        if (weekEnd > periodEnd) {
          weekEnd.setTime(periodEnd.getTime());
          weekEnd.setDate(weekEnd.getDate() - 1);
        }

        const weekLabel = `Week of ${weekStart.getDate()}`;

        // Find events in this week
        const weekEvents = sortedData.filter(
          (item) => item.date >= weekStart && item.date <= weekEnd,
        );

        // Add the week even if it has no events (will show as zero)
        weeklyData.push({
          label: weekLabel,
          income: weekEvents.reduce((sum, item) => sum + item.income, 0),
          expense: weekEvents.reduce((sum, item) => sum + item.expense, 0),
          net: weekEvents.reduce((sum, item) => sum + item.net, 0),
          startDate: normalizedWeekStart,
          endDate: normalizedWeekEnd,
          eventCount: weekEvents.reduce(
            (sum, item) => sum + item.events.length,
            0,
          ),
        });
      }

      return weeklyData;
    }

    case 'quarterly': {
      // For quarterly view, show weekly breakdown for better granularity
      // Include all weeks even if they have no data (show as zero)
      const weeklyData: AggregatedPeriodData[] = [];

      for (
        let weekStart = new Date(periodStart);
        weekStart < periodEnd;
        weekStart.setDate(weekStart.getDate() + 7)
      ) {
        const normalizedWeekStart = DateUtils.toDateAtNoonUTC(weekStart);
        const weekEnd = new Date(normalizedWeekStart);
        weekEnd.setDate(weekEnd.getDate() + 6);
        const normalizedWeekEnd = DateUtils.toDateAtNoonUTC(weekEnd);

        // Ensure we don't go past the period end
        if (weekEnd > periodEnd) {
          weekEnd.setTime(periodEnd.getTime());
          weekEnd.setDate(weekEnd.getDate() - 1);
        }

        const weekEvents = sortedData.filter(
          (item) => item.date >= weekStart && item.date <= weekEnd,
        );

        const weekLabel = weekStart.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        });

        // Always add the week, even if it has no events (will show as zero)
        weeklyData.push({
          label: weekLabel,
          income: weekEvents.reduce((sum, item) => sum + item.income, 0),
          expense: weekEvents.reduce((sum, item) => sum + item.expense, 0),
          net: weekEvents.reduce((sum, item) => sum + item.net, 0),
          startDate: normalizedWeekStart,
          endDate: normalizedWeekEnd,
          eventCount: weekEvents.reduce(
            (sum, item) => sum + item.events.length,
            0,
          ),
        });
      }

      return weeklyData;
    }

    case 'yearly': {
      // For yearly view, show monthly breakdown for the entire year
      // Include all months even if they have no data (show as zero)
      const monthlyData = new Map<string, AggregatedPeriodData>();

      // Get the year from the period range
      const year = periodStart.getFullYear();

      // First, create entries for all 12 months with zero values
      for (let month = 0; month < 12; month++) {
        const monthStart = DateUtils.toDateAtNoonUTC(`${year}-${String(month + 1).padStart(2, '0')}-01`);
        const monthEnd = DateUtils.getLastDayOfMonth(monthStart);

        // Only include months within the period range
        if (monthStart >= periodStart && monthStart < periodEnd) {
          const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
          const monthLabel = monthStart.toLocaleDateString('en-US', {
            month: 'short',
          });

          monthlyData.set(monthKey, {
            label: monthLabel,
            income: 0,
            expense: 0,
            net: 0,
            startDate: monthStart,
            endDate: monthEnd,
            eventCount: 0,
          });
        }
      }

      // Then, add the actual data for months that have transactions
      sortedData.forEach((item) => {
        const monthKey = `${item.date.getFullYear()}-${String(item.date.getMonth() + 1).padStart(2, '0')}`;

        const mData = monthlyData.get(monthKey);
        if (mData) {
          mData.income += item.income;
          mData.expense += item.expense;
          mData.net += item.net;
          mData.eventCount += item.events.length;
        }
      });

      return Array.from(monthlyData.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([_, data]) => data);
    }

    default:
      return [];
  }
}

/**
 * Gets expense events grouped by category for a period
 */
export function getExpensesByCategory(
  itemEvents: ItemEvent[],
  categories: Category[],
  currency: string,
  period: PeriodType,
  offset: number = 0,
): { name: string; value: number; category: Category | undefined; eventCount: number }[] {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    itemEvents,
    categories,
    offset,
  );

  const categoryTotals = new Map<
    string,
    { value: number; category: Category | undefined; eventCount: number }
  >();

  itemEvents
    .filter((event) => {
      const eventDate = event.dueOn.toDate();
      // First check if category is embedded in the event (from resolved history)
      // Otherwise look it up in the current categories array
      const category =
        event.item?.category ||
        categories.find((c) => c.id === event.item?.cat);
      return (
        event.sts !== ItemEventStatus.Deleted &&
        category?.typ === 'E' &&
        eventDate >= startDate &&
        eventDate < endDate
      );
    })
    .forEach((event) => {
      // Use embedded category first (for resolved items with deleted categories)
      // Otherwise look it up in the current categories array
      const category =
        event.item?.category ||
        categories.find((c) => c.id === event.item?.cat);
      const categoryName = category?.nm || 'Uncategorized';

      if (!categoryTotals.has(categoryName)) {
        categoryTotals.set(categoryName, { value: 0, category, eventCount: 0 });
      }

      const catData = categoryTotals.get(categoryName)!;
      catData.value += NumberUtils.currencyToMajorUnits(
        Math.abs(event.amt),
        currency,
      );
      catData.eventCount += 1;
    });

  return Array.from(categoryTotals.entries())
    .map(([name, data]) => ({ name, ...data }))
    .sort((a, b) => b.value - a.value);
}

/**
 * Gets account balance projections for a period
 */
export function getAccountBalanceProjections(
  itemEvents: ItemEvent[],
  accounts: any[],
  categories: Category[],
  currency: string,
  period: PeriodType,
  offset: number = 0,
): Array<{
  date: string;
  [accountName: string]: number | string;
  total: number;
}> {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    itemEvents,
    categories,
    offset,
  );

  const sortedEvents = itemEvents
    .filter((event) => {
      const eventDate = event.dueOn.toDate();
      return (
        event.sts !== ItemEventStatus.Deleted &&
        eventDate >= startDate &&
        eventDate < endDate
      );
    })
    .sort((a, b) => a.dueOn.toDate().getTime() - b.dueOn.toDate().getTime());

  const dailyBalances = new Map<string, any>();
  const accountBalances = new Map<string, number>();

  // Initialize account balances (convert from minor to major units)
  accounts.forEach((account) => {
    const balanceInMajorUnits = NumberUtils.currencyToMajorUnits(
      account.bal || 0,
      currency,
    );
    accountBalances.set(account.nm, balanceInMajorUnits);
  });

  sortedEvents.forEach((event) => {
    const date = event.dueOn.toDate();
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

    // Update account balance
    const accountName =
      accounts.find((a) => a.id === event.item?.act)?.nm || 'Default';
    const currentBalance = accountBalances.get(accountName) || 0;
    const category =
      event.item?.category || categories.find((c) => c.id === event.item?.cat);
    const isIncome = category?.typ === 'I';
    const amountInMajorUnits = NumberUtils.currencyToMajorUnits(
      Math.abs(event.amt),
      currency,
    );
    const newBalance = isIncome
      ? currentBalance + amountInMajorUnits
      : currentBalance - amountInMajorUnits;
    accountBalances.set(accountName, newBalance);

    // Create daily snapshot
    if (!dailyBalances.has(dateKey)) {
      const balanceSnapshot: any = {
        date: DateUtils.toDateAtNoonUTC(dateKey).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        }),
      };
      accounts.forEach((account) => {
        balanceSnapshot[account.nm] = accountBalances.get(account.nm) || 0;
      });
      balanceSnapshot.total = Array.from(accountBalances.values()).reduce(
        (sum, bal) => sum + bal,
        0,
      );
      dailyBalances.set(dateKey, balanceSnapshot);
    } else {
      const snapshot = dailyBalances.get(dateKey)!;
      accounts.forEach((account) => {
        snapshot[account.nm] = accountBalances.get(account.nm) || 0;
      });
      snapshot.total = Array.from(accountBalances.values()).reduce(
        (sum, bal) => sum + bal,
        0,
      );
    }
  });

  // Return appropriate number of data points based on period
  const dataPoints =
    period === 'daily'
      ? 30
      : period === 'weekly'
        ? 84
        : period === 'monthly'
          ? 365
          : 730;
  return Array.from(dailyBalances.values()).slice(0, dataPoints);
}

/**
 * Gets a human-readable display name for a period
 */
export function getPeriodDisplayName(
  period: PeriodType,
  startDate: Date,
  endDate: Date,
  isCurrentPeriod: boolean,
): string {
  switch (period) {
    case 'daily':
      if (isCurrentPeriod) {
        return 'today';
      }
      // Return the actual date
      return startDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });

    case 'weekly':
      if (isCurrentPeriod) {
        return 'this week';
      }
      // Return "week of [date]"
      return `week of ${startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

    case 'payperiod': {
      if (isCurrentPeriod) {
        return 'this pay period';
      }
      // Return the date range
      const endDateFormatted = new Date(
        endDate.getTime() - 1,
      ).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return `${startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} - ${endDateFormatted}`;
    }

    case 'monthly':
      if (isCurrentPeriod) {
        return 'this month';
      }
      // Return month and year
      return startDate.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });

    case 'quarterly': {
      if (isCurrentPeriod) {
        return 'this quarter';
      }
      // Return quarter and year (Q1, Q2, Q3, Q4)
      const quarter = Math.floor(startDate.getMonth() / 3) + 1;
      return `Q${quarter} ${startDate.getFullYear()}`;
    }

    case 'yearly':
      if (isCurrentPeriod) {
        return 'this year';
      }
      // Return the year
      return startDate.getFullYear().toString();

    default:
      return 'this period';
  }
}

/**
 * Gets upcoming expenses for a period
 */
export function getUpcomingBills(
  itemEvents: ItemEvent[],
  categories: Category[],
  currency: string,
  period: PeriodType,
  offset: number = 0,
): {
  bills: Array<{
    name: string;
    amount: number;
    daysUntil: number;
    dueDate: string;
    category: string;
    urgency: string;
    event: ItemEvent;
  }>;
  summary: {
    totalAmount: number;
    criticalCount: number;
    avgBill: number;
    largestBill: number;
  };
} {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    DateUtils.toDateAtNoonUTC(new Date()),
    itemEvents,
    categories,
    offset,
  );

  const today = DateUtils.toDateAtNoonUTC(new Date());
  // Use the start date as reference when looking at past/future periods
  const referenceDate = offset !== 0 ? startDate : today;

  const bills = itemEvents
    .filter((event) => {
      if (event.sts === ItemEventStatus.Deleted) return false;
      // Include resolved items (merged from history) and scheduled items
      // Exclude paid items (marked as paid but not yet resolved with actual amount)
      if (event.sts === ItemEventStatus.Paid) return false;
      const category =
        event.item?.category ||
        categories.find((c) => c.id === event.item?.cat);
      if (category?.typ === 'I') return false; // Only expenses
      const eventDate = event.dueOn.toDate();

      // For current period (offset === 0), only show future bills from today onwards
      // But if the entire period is in the future, show all bills in the period
      if (offset === 0) {
        // If the period start is in the future, show all bills in the period
        if (startDate >= today) {
          return eventDate >= startDate && eventDate < endDate;
        }
        // Otherwise only show bills from today onwards
        return eventDate >= today && eventDate < endDate;
      }

      // For other periods, show all bills in the period
      return eventDate >= startDate && eventDate < endDate;
    })
    .map((event) => {
      const eventDate = event.dueOn.toDate();
      const daysFromStart = Math.ceil(
        (eventDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000),
      );
      const daysUntil = Math.ceil(
        (eventDate.getTime() - referenceDate.getTime()) / (24 * 60 * 60 * 1000),
      );

      // Calculate actual days from today for urgency determination
      const actualDaysFromToday = Math.ceil(
        (eventDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000),
      );

      // Always show actual days from today for better user understanding
      const displayDays = actualDaysFromToday;

      return {
        name: event.nm,
        amount: NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency),
        daysUntil: displayDays,
        eventDate: eventDate,
        dueDate: event.dueOn
          .toDate()
          .toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        category:
          (
            event.item?.category ||
            categories.find((c) => c.id === event.item?.cat)
          )?.nm || 'Uncategorized',
        urgency:
          actualDaysFromToday <= 3
            ? 'critical'
            : actualDaysFromToday <= 7
              ? 'warning'
              : 'normal',
        isPaid:
          event.sts === ItemEventStatus.Paid ||
          event.sts === ItemEventStatus.Resolved,
        event,
      };
    })
    .sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime());

  const totalAmount = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const criticalCount = bills.filter(
    (bill) => bill.urgency === 'critical',
  ).length;
  const avgBill = bills.length > 0 ? totalAmount / bills.length : 0;
  const largestBill =
    bills.length > 0 ? Math.max(...bills.map((b) => b.amount)) : 0;

  return {
    bills,
    summary: {
      totalAmount,
      criticalCount,
      avgBill,
      largestBill,
    },
  };
}
