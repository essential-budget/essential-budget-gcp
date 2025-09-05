import { ItemEvent, Category } from '@/features/budget-tracker/types';
import { PeriodType } from './PeriodSelector';

export function getDateRangeForPeriod(
  period: PeriodType, 
  baseDate: Date = new Date(),
  itemEvents?: ItemEvent[],
  categories?: Category[],
  offset: number = 0
): { startDate: Date; endDate: Date } {
  const today = new Date(baseDate);
  today.setHours(0, 0, 0, 0);
  
  const startDate = new Date(today);
  const endDate = new Date(today);
  
  // Start from logical boundaries based on period type
  switch (period) {
    case 'daily':
      // Daily starts from today
      startDate.setDate(startDate.getDate() + offset);
      endDate.setDate(endDate.getDate() + offset + 1);
      break;
    case 'weekly': {
      // Weekly starts from beginning of current week (Sunday)
      const dayOfWeek = startDate.getDay();
      startDate.setDate(startDate.getDate() - dayOfWeek + (offset * 7));
      endDate.setTime(startDate.getTime());
      endDate.setDate(endDate.getDate() + 7);
      break;
    }
    case 'payperiod': {
      // Find unique income dates (group same-day incomes)
      if (itemEvents && categories) {
        const incomeEventsMap = new Map<string, Date>();
        
        itemEvents
          .filter(event => {
            const category = categories.find(c => c.id === event.item?.cat);
            return category?.typ === 'I';
          })
          .forEach(event => {
            const date = event.dueOn.toDate();
            const dateKey = date.toISOString().split('T')[0];
            if (!incomeEventsMap.has(dateKey)) {
              incomeEventsMap.set(dateKey, date);
            }
          });
        
        const allIncomeDates = Array.from(incomeEventsMap.values())
          .sort((a, b) => a.getTime() - b.getTime());
        
        if (allIncomeDates.length === 0) {
          // No income events, default to monthly periods
          startDate.setDate(startDate.getDate() + (offset * 30));
          endDate.setDate(endDate.getDate() + (offset * 30) + 30);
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
                const avgDays = (allIncomeDates[allIncomeDates.length - 1].getTime() - allIncomeDates[0].getTime()) 
                  / (allIncomeDates.length - 1) / (24 * 60 * 60 * 1000);
                endDate.setTime(startDate.getTime());
                endDate.setDate(endDate.getDate() + Math.round(avgDays));
              } else {
                endDate.setTime(startDate.getTime());
                endDate.setDate(endDate.getDate() + 30); // Default to 30 days
              }
            }
          } else if (targetIndex < 0) {
            // Before first income - estimate backwards
            const firstIncomeDate = allIncomeDates[0];
            const avgDays = allIncomeDates.length > 1 
              ? (allIncomeDates[1].getTime() - allIncomeDates[0].getTime()) / (24 * 60 * 60 * 1000)
              : 30;
            
            startDate.setTime(firstIncomeDate.getTime());
            startDate.setDate(startDate.getDate() + (targetIndex * Math.round(avgDays)));
            endDate.setTime(startDate.getTime());
            endDate.setDate(endDate.getDate() + Math.round(avgDays));
          } else {
            // After last income - estimate forwards
            const lastIncomeDate = allIncomeDates[allIncomeDates.length - 1];
            const avgDays = allIncomeDates.length > 1
              ? (allIncomeDates[allIncomeDates.length - 1].getTime() - allIncomeDates[0].getTime()) 
                / (allIncomeDates.length - 1) / (24 * 60 * 60 * 1000)
              : 30;
            
            const periodsAfterLast = targetIndex - (allIncomeDates.length - 1);
            startDate.setTime(lastIncomeDate.getTime());
            startDate.setDate(startDate.getDate() + ((periodsAfterLast - 1) * Math.round(avgDays)));
            endDate.setTime(startDate.getTime());
            endDate.setDate(endDate.getDate() + Math.round(avgDays));
          }
        }
      } else {
        startDate.setDate(startDate.getDate() + (offset * 30));
        endDate.setDate(endDate.getDate() + (offset * 30) + 30);
      }
      break;
    }
    case 'monthly':
      // Monthly starts from the 1st of the current month
      startDate.setDate(1);
      startDate.setMonth(startDate.getMonth() + offset);
      endDate.setTime(startDate.getTime());
      endDate.setMonth(endDate.getMonth() + 1);
      break;
    case 'quarterly': {
      // Quarterly starts from the beginning of the current quarter
      const currentQuarter = Math.floor(startDate.getMonth() / 3);
      startDate.setDate(1);
      startDate.setMonth(currentQuarter * 3 + (offset * 3));
      endDate.setTime(startDate.getTime());
      endDate.setMonth(endDate.getMonth() + 3);
      break;
    }
    case 'yearly':
      // Yearly starts from January 1st of the current year
      startDate.setMonth(0, 1); // January 1st
      startDate.setFullYear(startDate.getFullYear() + offset);
      endDate.setTime(startDate.getTime());
      endDate.setFullYear(endDate.getFullYear() + 1);
      break;
  }
  
  return { startDate, endDate };
}

export function filterEventsByPeriod(
  events: ItemEvent[],
  period: PeriodType,
  baseDate: Date = new Date(),
  categories?: Category[],
  offset: number = 0
): ItemEvent[] {
  const { startDate, endDate } = getDateRangeForPeriod(period, baseDate, events, categories, offset);
  
  return events.filter(event => {
    const eventDate = event.dueOn.toDate();
    return eventDate >= startDate && eventDate < endDate;
  });
}

export function formatDateRange(startDate: Date, endDate: Date): string {
  const formatOptions: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  const start = startDate.toLocaleDateString('en-US', formatOptions);
  const end = new Date(endDate.getTime() - 1).toLocaleDateString('en-US', formatOptions); // Subtract 1ms to show inclusive end date
  
  // If same day, just show one date
  if (start === end) {
    return start;
  }
  
  // If same year, omit year from start date
  if (startDate.getFullYear() === endDate.getFullYear()) {
    const startNoYear = startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${startNoYear} - ${end}`;
  }
  
  return `${start} - ${end}`;
}

export function hasDataInPeriod(
  events: ItemEvent[],
  period: PeriodType,
  offset: number,
  categories?: Category[]
): boolean {
  const { startDate, endDate } = getDateRangeForPeriod(period, new Date(), events, categories, offset);
  
  return events.some(event => {
    const eventDate = event.dueOn.toDate();
    return eventDate >= startDate && eventDate < endDate;
  });
}