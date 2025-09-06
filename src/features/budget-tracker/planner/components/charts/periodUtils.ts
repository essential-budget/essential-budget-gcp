import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';
import { PeriodType } from './PeriodSelector';
import { getDateRangeForPeriod } from '../../utils/chartUtils';
import { NumberUtils } from '@/core/utils/NumberUtils';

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
  offset: number = 0
): { dailyData: Map<string, PeriodEventData>; periodStart: Date; periodEnd: Date } {
  const { startDate: periodStart, endDate: periodEnd } = getDateRangeForPeriod(
    period,
    new Date(),
    itemEvents,
    categories,
    offset
  );

  const dataMap = new Map<string, PeriodEventData>();

  itemEvents
    .filter(event => {
      const eventDate = event.dueOn.toDate();
      return event.sts !== ItemEventStatus.Deleted &&
             eventDate >= periodStart &&
             eventDate < periodEnd;
    })
    .forEach(event => {
      const date = event.dueOn.toDate();
      const dateKey = date.toISOString().split('T')[0];
      
      if (!dataMap.has(dateKey)) {
        dataMap.set(dateKey, { 
          date, 
          income: 0, 
          expense: 0, 
          net: 0,
          events: []
        });
      }
      
      const dayData = dataMap.get(dateKey)!;
      const category = event.item?.category || categories.find(c => c.id === event.item?.cat);
      const isIncome = category?.typ === 'I';
      const amountInMajorUnits = NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
      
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
  period: PeriodType
): AggregatedPeriodData[] {
  const sortedData = Array.from(dailyData.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  switch (period) {
    case 'daily':
      // Return each day as is
      return sortedData.map(item => ({
        label: item.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        income: item.income,
        expense: item.expense,
        net: item.net,
        startDate: item.date,
        endDate: item.date,
        eventCount: item.events.length
      }));

    case 'weekly': {
      // Group by week
      const weeklyData: AggregatedPeriodData[] = [];
      for (let weekStart = new Date(periodStart); weekStart < periodEnd; weekStart.setDate(weekStart.getDate() + 7)) {
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekEnd.getDate() + 6);
        
        const weekEvents = sortedData.filter(item => 
          item.date >= weekStart && item.date <= weekEnd
        );
        
        if (weekEvents.length > 0) {
          weeklyData.push({
            label: `Week of ${weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
            income: weekEvents.reduce((sum, item) => sum + item.income, 0),
            expense: weekEvents.reduce((sum, item) => sum + item.expense, 0),
            net: weekEvents.reduce((sum, item) => sum + item.net, 0),
            startDate: new Date(weekStart),
            endDate: new Date(weekEnd),
            eventCount: weekEvents.reduce((sum, item) => sum + item.events.length, 0)
          });
        }
      }
      return weeklyData;
    }

    case 'payperiod': {
      // If too many days, break into weeks
      if (sortedData.length > 15) {
        const weekMap = new Map<number, AggregatedPeriodData>();
        
        sortedData.forEach(item => {
          const weekNum = Math.floor((item.date.getTime() - periodStart.getTime()) / (7 * 24 * 60 * 60 * 1000));
          if (!weekMap.has(weekNum)) {
            const weekStart = new Date(periodStart);
            weekStart.setDate(weekStart.getDate() + (weekNum * 7));
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekEnd.getDate() + 6);
            
            weekMap.set(weekNum, {
              label: `Week ${weekNum + 1}`,
              income: 0,
              expense: 0,
              net: 0,
              startDate: weekStart,
              endDate: weekEnd,
              eventCount: 0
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
      return sortedData.map(item => ({
        label: item.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        income: item.income,
        expense: item.expense,
        net: item.net,
        startDate: item.date,
        endDate: item.date,
        eventCount: item.events.length
      }));
    }

    case 'monthly': {
      // Group by month
      const monthlyData = new Map<string, AggregatedPeriodData>();
      sortedData.forEach(item => {
        const monthKey = `${item.date.getFullYear()}-${String(item.date.getMonth() + 1).padStart(2, '0')}`;
        const monthLabel = item.date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        
        if (!monthlyData.has(monthKey)) {
          const monthStart = new Date(item.date.getFullYear(), item.date.getMonth(), 1);
          const monthEnd = new Date(item.date.getFullYear(), item.date.getMonth() + 1, 0);
          
          monthlyData.set(monthKey, { 
            label: monthLabel, 
            income: 0, 
            expense: 0, 
            net: 0,
            startDate: monthStart,
            endDate: monthEnd,
            eventCount: 0
          });
        }
        
        const monthData = monthlyData.get(monthKey)!;
        monthData.income += item.income;
        monthData.expense += item.expense;
        monthData.net += item.net;
        monthData.eventCount += item.events.length;
      });
      
      return Array.from(monthlyData.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([_, data]) => data);
    }

    case 'quarterly': {
      // Group by quarter
      const quarterlyData = new Map<string, AggregatedPeriodData>();
      sortedData.forEach(item => {
        const year = item.date.getFullYear();
        const quarter = Math.floor(item.date.getMonth() / 3) + 1;
        const quarterKey = `${year}-Q${quarter}`;
        const quarterLabel = `Q${quarter} ${year}`;
        
        if (!quarterlyData.has(quarterKey)) {
          const quarterStart = new Date(year, (quarter - 1) * 3, 1);
          const quarterEnd = new Date(year, quarter * 3, 0);
          
          quarterlyData.set(quarterKey, { 
            label: quarterLabel, 
            income: 0, 
            expense: 0, 
            net: 0,
            startDate: quarterStart,
            endDate: quarterEnd,
            eventCount: 0
          });
        }
        
        const qData = quarterlyData.get(quarterKey)!;
        qData.income += item.income;
        qData.expense += item.expense;
        qData.net += item.net;
        qData.eventCount += item.events.length;
      });
      
      return Array.from(quarterlyData.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([_, data]) => data);
    }

    case 'yearly': {
      // Group by year
      const yearlyData = new Map<string, AggregatedPeriodData>();
      sortedData.forEach(item => {
        const year = item.date.getFullYear();
        const yearKey = String(year);
        
        if (!yearlyData.has(yearKey)) {
          const yearStart = new Date(year, 0, 1);
          const yearEnd = new Date(year, 11, 31);
          
          yearlyData.set(yearKey, { 
            label: yearKey, 
            income: 0, 
            expense: 0, 
            net: 0,
            startDate: yearStart,
            endDate: yearEnd,
            eventCount: 0
          });
        }
        
        const yData = yearlyData.get(yearKey)!;
        yData.income += item.income;
        yData.expense += item.expense;
        yData.net += item.net;
        yData.eventCount += item.events.length;
      });
      
      return Array.from(yearlyData.entries())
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
  offset: number = 0
): { name: string; value: number; category: Category | undefined }[] {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    new Date(),
    itemEvents,
    categories,
    offset
  );

  const categoryTotals = new Map<string, { value: number; category: Category | undefined }>();

  itemEvents
    .filter(event => {
      const eventDate = event.dueOn.toDate();
      // First check if category is embedded in the event (from resolved history)
      // Otherwise look it up in the current categories array
      const category = event.item?.category || categories.find(c => c.id === event.item?.cat);
      return event.sts !== ItemEventStatus.Deleted &&
             category?.typ === 'E' &&
             eventDate >= startDate &&
             eventDate < endDate;
    })
    .forEach(event => {
      // Use embedded category first (for resolved items with deleted categories)
      // Otherwise look it up in the current categories array
      const category = event.item?.category || categories.find(c => c.id === event.item?.cat);
      const categoryName = category?.nm || 'Uncategorized';
      
      if (!categoryTotals.has(categoryName)) {
        categoryTotals.set(categoryName, { value: 0, category });
      }
      
      const catData = categoryTotals.get(categoryName)!;
      catData.value += NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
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
  offset: number = 0
): Array<{
  date: string;
  [accountName: string]: number | string;
  total: number;
}> {
  const { startDate, endDate } = getDateRangeForPeriod(
    period,
    new Date(),
    itemEvents,
    categories,
    offset
  );

  const sortedEvents = itemEvents
    .filter(event => {
      const eventDate = event.dueOn.toDate();
      return event.sts !== ItemEventStatus.Deleted &&
             eventDate >= startDate &&
             eventDate < endDate;
    })
    .sort((a, b) => a.dueOn.toDate().getTime() - b.dueOn.toDate().getTime());

  const dailyBalances = new Map<string, any>();
  const accountBalances = new Map<string, number>();

  // Initialize account balances (convert from minor to major units)
  accounts.forEach(account => {
    const balanceInMajorUnits = NumberUtils.currencyToMajorUnits(account.bal || 0, currency);
    accountBalances.set(account.nm, balanceInMajorUnits);
  });

  sortedEvents.forEach(event => {
    const date = event.dueOn.toDate();
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    
    // Update account balance
    const accountName = accounts.find(a => a.id === event.item?.act)?.nm || 'Default';
    const currentBalance = accountBalances.get(accountName) || 0;
    const category = event.item?.category || categories.find(c => c.id === event.item?.cat);
    const isIncome = category?.typ === 'I';
    const amountInMajorUnits = NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
    const newBalance = isIncome ? currentBalance + amountInMajorUnits : currentBalance - amountInMajorUnits;
    accountBalances.set(accountName, newBalance);

    // Create daily snapshot
    if (!dailyBalances.has(dateKey)) {
      const balanceSnapshot: any = { 
        date: new Date(dateKey).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      };
      accounts.forEach(account => {
        balanceSnapshot[account.nm] = accountBalances.get(account.nm) || 0;
      });
      balanceSnapshot.total = Array.from(accountBalances.values()).reduce((sum, bal) => sum + bal, 0);
      dailyBalances.set(dateKey, balanceSnapshot);
    } else {
      const snapshot = dailyBalances.get(dateKey)!;
      accounts.forEach(account => {
        snapshot[account.nm] = accountBalances.get(account.nm) || 0;
      });
      snapshot.total = Array.from(accountBalances.values()).reduce((sum, bal) => sum + bal, 0);
    }
  });

  // Return appropriate number of data points based on period
  const dataPoints = period === 'daily' ? 30 : period === 'weekly' ? 84 : period === 'monthly' ? 365 : 730;
  return Array.from(dailyBalances.values()).slice(0, dataPoints);
}

/**
 * Gets upcoming bills for a period
 */
export function getUpcomingBills(
  itemEvents: ItemEvent[],
  categories: Category[],
  currency: string,
  period: PeriodType,
  offset: number = 0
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
    new Date(),
    itemEvents,
    categories,
    offset
  );

  const today = new Date();
  const bills = itemEvents
    .filter(event => {
      if (event.sts === ItemEventStatus.Deleted || event.sts === ItemEventStatus.Paid) return false;
      const category = event.item?.category || categories.find(c => c.id === event.item?.cat);
      if (category?.typ === 'I') return false; // Only expenses
      const eventDate = event.dueOn.toDate();
      return eventDate >= startDate && eventDate < endDate;
    })
    .map(event => {
      const daysUntil = Math.ceil((event.dueOn.toDate().getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
      return {
        name: event.nm,
        amount: NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency),
        daysUntil,
        dueDate: event.dueOn.toDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        category: (event.item?.category || categories.find(c => c.id === event.item?.cat))?.nm || 'Uncategorized',
        urgency: daysUntil <= 3 ? 'critical' : daysUntil <= 7 ? 'warning' : 'normal',
        event
      };
    })
    .sort((a, b) => a.daysUntil - b.daysUntil);

  const totalAmount = bills.reduce((sum, bill) => sum + bill.amount, 0);
  const criticalCount = bills.filter(bill => bill.urgency === 'critical').length;
  const avgBill = bills.length > 0 ? totalAmount / bills.length : 0;
  const largestBill = bills.length > 0 ? Math.max(...bills.map(b => b.amount)) : 0;

  return {
    bills,
    summary: {
      totalAmount,
      criticalCount,
      avgBill,
      largestBill
    }
  };
}