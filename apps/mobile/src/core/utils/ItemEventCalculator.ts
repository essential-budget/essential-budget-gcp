/**
 * ItemEventCalculator - Advanced scheduling and event generation utility for budgeting applications
 *
 * This utility calculates recurring financial events for a budgeting application, providing support for:
 *
 * Schedule Types:
 * - One-time events on specific dates
 * - Weekly recurring events (by day of week)
 * - Monthly recurring events (by date of month)
 * - Custom intervals (e.g., "every 3 weeks", "every 2 months")
 * - Events with start/end dates or indefinite
 *
 * Event Generation Features:
 * - Calculates event occurrences based on scheduling rules
 * - Supports deleted/resolved event handling
 * - Handles custom event changes and overrides
 * - Maintains event position tracking across recurrences
 * - Properly sorts events by date, priority, and type
 * - Calculates and tracks running account balances
 * - Supports custom grouping headers (Month/Week/Pay Period)
 * - Tracks all monetary values in cents for precision
 *
 * Schedule Rules:
 * - Handles multiple days for weekly schedules (e.g., every Mon/Wed/Fri)
 * - Supports multiple dates for monthly schedules (e.g., 1st and 15th)
 * - Automatically adjusts for months with fewer days
 * - Supports variable intervals (e.g., every X weeks/months)
 * - Smart handling of start/end dates and first occurrences
 *
 * Event Change Tracking:
 * - Supports modifications to individual occurrences
 * - Tracks status changes (Scheduled/Resolved/Deleted/Paid)
 * - Maintains audit trail of changes
 * - Handles payment date adjustments
 * - Supports amount overrides
 *
 * Balance Calculations:
 * - Tracks running balances across multiple accounts
 * - Handles income vs expense calculations
 * - All calculations performed in cents for accuracy
 * - Provides currency values for display
 *
 * Additional Features:
 * - Timezone-safe date handling
 * - Proper sorting of mixed income/expense items
 * - Configurable forecast period
 * - Optional grouping with running totals
 * - Comprehensive validation and error checking
 *
 * @example
 * ```typescript
 * const events = calculateItemEvents({
 *   items: budgetItems,
 *   accounts: userAccounts,
 *   categories: itemCategories,
 *   settings: { plnHd: PlannerHeaderType.Month },
 *   forecastYears: 1
 * });
 * ```
 */
import {
  Item,
  Account,
  Category,
  Schedule,
  ItemEvent,
  ItemEventHeader,
  PlannerHeaderType,
  ItemEventChange,
  INCOME_CATEGORY,
  DAYS_IN_WEEK,
  ItemEventStatus,
  formatItemEventStatus,
} from '@/features/budget-tracker/types';
import { Timestamp } from 'firebase/firestore';
import { DateUtils } from './DateUtils';

// Type Definitions
type GridItemEvent = ItemEvent | ItemEventHeader;

interface ItemEventInfo {
  item: Item;
  schedule: Schedule;
  dueOn: Timestamp;
}

interface CalculateItemEventsParams {
  items: Item[];
  changes: ItemEventChange[];
  accounts: Account[];
  categories: Category[];
  settings?: {
    plnHd?: number; // PlannerHeaderType
  };
  forecastYears?: number;
}

interface HeaderInfo {
  id: string;
  nm: string;
}

/**
 * Main function to calculate item events based on schedules and generate headers if needed.
 * All monetary calculations are performed in lowest currrency unit (cents, etc.) for precision.
 */
export const calculateItemEvents = ({
  items,
  changes,
  accounts,
  categories,
  settings,
  forecastYears = 5,
}: CalculateItemEventsParams): GridItemEvent[] => {
  // console.log('>>> changes')
  // console.log(JSON.stringify(changes, null, 2))

  if (!items?.length) {
    return [];
  }

  let itemEvents: ItemEvent[] = [];

  // Calculate end of forecast period - through December 31st of the last year
  const today = DateUtils.toDateAtNoonUTC(new Date());
  const targetYear = today.getFullYear() + forecastYears;
  // Create Dec 31st at noon UTC to avoid timezone issues
  const endOfForecast = DateUtils.toDateAtNoonUTC(`${targetYear}-12-31`);

  // Process each item
  items.forEach((item) => {
    const itemEventInfos: ItemEventInfo[] = generateEventInfos(
      item,
      endOfForecast,
    );

    // Create final item events with position numbers
    let pos = 1;
    for (const info of itemEventInfos) {
      const deleted = item.del?.includes(pos);
      const resolved = item.res?.includes(pos);

      if (!deleted && !resolved) {
        const change = changes.find(
          (c) => c.itemId === item.id && c.pos === pos,
        );
        // if (change) {
        //   console.log('>>> change')
        //   console.log(JSON.stringify(change, null, 2))
        // }
        const event = createEvent(
          item,
          info.schedule,
          info.dueOn,
          pos,
          change,
          accounts,
          categories,
        );
        event.change = change;
        itemEvents.push(event);
      }
      pos++;
    }
  });

  // console.log('>>> before sort')
  // console.log(JSON.stringify(itemEvents.map(e => (`event - nm: ${e.nm}, payOn: ${e.payOn.toDate().toISOString()} pos: ${e.pos}, sort: ${e.sort} | change - sort: ${e.change?.sort ?? 'undefined'}`)), null, 2))

  // Sort all events
  itemEvents = sortItemEvents(itemEvents);

  // console.log('>>> after sort')
  // console.log(JSON.stringify(itemEvents.map(e => (`event - nm: ${e.nm}, payOn: ${e.payOn.toDate().toISOString()} pos: ${e.pos}, sort: ${e.sort} | change - sort: ${e.change?.sort ?? 'undefined'}`)), null, 2))

  // Calculate running totals and add headers if needed
  const totals = accounts.map((act) => ({ nm: act.nm, bal: act.bal })); // Already in cents from Firestore
  const itemEventsWithHeaders: GridItemEvent[] = [];
  let currentHeader: ItemEventHeader | undefined;

  // For pay periods, pre-identify all income event dates
  let incomeDates: Set<string> | undefined;
  if (settings?.plnHd === PlannerHeaderType.PayPeriod) {
    incomeDates = new Set<string>();
    itemEvents.forEach(event => {
      if (event.item.category.typ === INCOME_CATEGORY) {
        const dateKey = event.payOn.toDate().toDateString();
        incomeDates!.add(dateKey);
      }
    });
  }

  itemEvents.forEach((event, index) => {
    // Update running totals (all values already in cents)
    const accountIndex = accounts.findIndex(
      (a) => a.id === event.item.account.id,
    );
    const amount = event.change?.amt ?? event.amt;
    totals[accountIndex].bal +=
      event.item.category.typ === INCOME_CATEGORY ? amount : -amount;
    event.index = index;
    // Create new instances of both the array and each object inside it
    event.totals = totals.map((total) => ({ ...total }));

    // Add headers if enabled
    if (settings?.plnHd) {
      const headerInfo = getHeaderInfo(event, settings.plnHd, incomeDates);

      if (
        headerInfo &&
        (!currentHeader || currentHeader.nm !== headerInfo.nm)
      ) {
        if (currentHeader) {
          currentHeader.diff = currentHeader.inc + currentHeader.exp;
        }

        // Start a new header
        currentHeader = {
          header: true,
          id: headerInfo.id,
          nm: headerInfo.nm,
          inc: 0,
          exp: 0,
          diff: 0,
          payOn: event.payOn,
        };

        // Insert header
        itemEventsWithHeaders.push(currentHeader);
      }

      if (currentHeader) {
        if (event.item.category.typ === INCOME_CATEGORY) {
          currentHeader.inc += amount;
        } else {
          currentHeader.exp -= amount;
        }
      }
    }

    // Insert event
    itemEventsWithHeaders.push(event);
  });

  // Calculate final header difference
  if (currentHeader) {
    currentHeader.diff = currentHeader.inc + currentHeader.exp;
  }

  return itemEventsWithHeaders;
};

/**
 * Creates a single event instance with proper handling of changes and status
 */
function createEvent(
  item: Item,
  schedule: Schedule,
  dueDate: Timestamp,
  position: number,
  change?: ItemEventChange,
  accounts?: Account[],
  categories?: Category[],
): ItemEvent {
  const event: ItemEvent = {
    header: false,
    id: `${item.id}-${position}`,
    index: 0,
    pos: position,
    nm: item.nm,
    displayName: `${item.nm} (${position})`,
    des: item.des,
    sort: item.sort,
    amt: schedule.amt, // Already in cents
    sts: ItemEventStatus.Scheduled,
    adj: 0,
    totals: [],
    dueOn: dueDate,
    payOn: Timestamp.fromMillis(DateUtils.getStartOfDaySeconds(dueDate) * 1000),
    item,
    schedule,
    change,
  };

  // Apply any existing changes
  if (change) {
    // console.log('Applying change to event:', JSON.stringify({
    //   eventId: event.id,
    //   before: {
    //     sort: event.sort,
    //     payOn: event.payOn.toDate()
    //   },
    //   change: {
    //     sort: change.sort,
    //     payOn: change.payOn?.toDate()
    //   }
    // }, null, 2));

    if (change.nm) {
      event.nm = change.nm;
      event.displayName = `${change.nm} (${position})`;
    }
    if (change.des) event.des = change.des;
    if (change.amt !== undefined) {
      event.amt = change.amt;
    }
    if (change.sort !== undefined) {
      // console.log(`>>> changing sort from event.sort ${event.sort} to change.sort ${change.sort}`);
      event.sort = change.sort;
      // console.log(JSON.stringify(
      //   {
      //     index: event.index,
      //     id: event.id,
      //     nm: event.nm,
      //     payOn: event.payOn.seconds,
      //     payOnFormatted: DateUtils.formatDate(event.payOn.toDate()),
      //     sort: event.sort,
      //   }
      //   , null, 2))
    }
    if (change.sts) event.sts = change.sts;
    if (change.payOn) {
      event.payOn = change.payOn;
      event.adj = DateUtils.getDaysDifference(event.payOn, event.dueOn);
    }
    if (change.pdOn) {
      event.pdOn = change.pdOn;
    }

    // Handle account changes
    if (change.act && accounts) {
      const newAccount = accounts.find((a) => a.id === change.act);
      if (newAccount) {
        // Create a new item object with the updated account
        event.item = {
          ...event.item,
          account: newAccount,
        };
      }
    }

    // Handle category changes
    if (change.cat && categories) {
      const newCategory = categories.find((c) => c.id === change.cat);
      if (newCategory) {
        // Create a new item object with the updated category
        event.item = {
          ...event.item,
          category: newCategory,
        };
      }
    }
  }
  event.stsFormatted = formatItemEventStatus(event.sts);

  return event;
}

/**
 * Generates event infos for an item based on its schedules
 */
function generateEventInfos(item: Item, endOfForecast: Date): ItemEventInfo[] {
  const itemEventInfos: ItemEventInfo[] = [];

  item.sch.forEach((schedule) => {
    if (!schedule.rep) {
      // Handle one-time occurrences
      if (schedule.on && schedule.on.toDate() <= endOfForecast) {
        itemEventInfos.push({
          item,
          schedule,
          dueOn: schedule.on,
        });
      }
      return;
    }

    // Handle repeating occurrences
    const increment = schedule.evy || 1;
    // Ensure dates are at noon UTC to avoid timezone issues
    const begDate = schedule.beg?.toDate() || DateUtils.toDateAtNoonUTC(new Date());
    const endDate = schedule.end ? schedule.end.toDate() : endOfForecast;

    if (!endDate) {
      return;
    }

    if (schedule.weekly && schedule.dys?.length) {
      generateWeeklyEvents(
        itemEventInfos,
        item,
        schedule,
        begDate,
        endDate,
        increment,
        endOfForecast,
      );
    } else if (!schedule.weekly && schedule.dts?.length) {
      generateMonthlyEvents(
        itemEventInfos,
        item,
        schedule,
        begDate,
        endDate,
        increment,
        endOfForecast,
      );
    }
  });

  return itemEventInfos;
}

/**
 * Generates events for weekly schedules
 */
function generateWeeklyEvents(
  itemEventInfos: ItemEventInfo[],
  item: Item,
  schedule: Schedule,
  begDate: Date,
  endDate: Date,
  increment: number,
  endOfForecast: Date,
): void {
  const currentDay = begDate.getDay();
  const weekDays = [...schedule.dys!].sort((a, b) => a - b);

  // Find first weekday that's >= current day (converted to 1-based)
  let firstDay = weekDays.find((d) => d - 1 >= currentDay);
  if (!firstDay) {
    firstDay = weekDays[0];
    begDate.setDate(
      begDate.getDate() + (DAYS_IN_WEEK - currentDay) + (firstDay - 1),
    );
  } else {
    begDate.setDate(begDate.getDate() + (firstDay - 1 - currentDay));
  }

  // Ensure we're working with noon UTC to avoid timezone issues
  const currentDate = new Date(DateUtils.toDateAtNoonUTC(begDate));
  let isFirstWeek = true;

  while (currentDate <= endDate) {
    weekDays.forEach((day) => {
      if (isFirstWeek && day - 1 < begDate.getDay()) {
        return;
      }

      const dueOn = new Date(currentDate);
      dueOn.setDate(dueOn.getDate() - dueOn.getDay() + (day - 1));
      // Normalize to noon UTC
      const normalizedDueOn = DateUtils.toDateAtNoonUTC(dueOn);

      if (normalizedDueOn <= endOfForecast && normalizedDueOn >= begDate) {
        itemEventInfos.push({
          item,
          schedule,
          dueOn: Timestamp.fromDate(normalizedDueOn),
        });
      }
    });

    isFirstWeek = false;
    currentDate.setDate(currentDate.getDate() + DAYS_IN_WEEK * increment);
  }
}

/**
 * Generates events for monthly schedules
 */
function generateMonthlyEvents(
  itemEventInfos: ItemEventInfo[],
  item: Item,
  schedule: Schedule,
  begDate: Date,
  endDate: Date,
  increment: number,
  endOfForecast: Date,
): void {
  const currentDate = begDate.getDate();
  const monthDates = [...schedule.dts!].sort((a, b) => a - b);

  // Find first date that's >= current date
  let firstDate = monthDates.find((d) => d >= currentDate);
  if (!firstDate) {
    firstDate = monthDates[0];
    // Fix: Set to day 1 before incrementing month to avoid JavaScript Date behavior
    // where setting month on day 31 can skip months (e.g., Jan 31 -> Mar 2)
    begDate.setDate(1);
    begDate.setMonth(begDate.getMonth() + 1);
  }

  // Adjust for months with fewer days
  const lastDayOfMonth = DateUtils.getLastDayOfMonthNumber(begDate);
  begDate.setDate(Math.min(firstDate, lastDayOfMonth));
  // Normalize to noon UTC
  const iterDate = new Date(DateUtils.toDateAtNoonUTC(begDate));
  let isFirstMonth = true;

  while (iterDate <= endDate) {
    monthDates.forEach((day) => {
      if (isFirstMonth && day < begDate.getDate() && !DateUtils.isLastDayIndicator(day)) {
        return;
      }

      // setDayOfMonth already returns noon UTC
      const dueOn = DateUtils.setDayOfMonth(iterDate, day);

      if (dueOn <= endOfForecast && dueOn >= begDate) {
        itemEventInfos.push({
          item,
          schedule,
          dueOn: Timestamp.fromDate(dueOn),
        });
      }
    });

    isFirstMonth = false;
    // Fix: Set to day 1 before incrementing month to avoid JavaScript Date behavior
    // where setting month on day 31 can skip months (e.g., Jan 31 -> Mar 2)
    iterDate.setDate(1);
    iterDate.setMonth(iterDate.getMonth() + increment);
  }
}

/**
 * Sorts item events by:
 * 1. Date - Groups all events with the same date together using DateUtils.compareTimestampDates
 * 2. Category type - Within each date group:
 *    - Income comes before expenses
 *    - Events without category type are treated as expenses
 * 3. Category sort order - Uses the category.sort value to maintain category grouping
 *    - Falls back to 0 if sort is undefined
 * 4. Item sort order - Uses the original item.sort value as tiebreaker
 *    - Falls back to 0 if sort is undefined
 * 5. Name - Alphabetical sort using:
 *    - change.nm if it exists
 *    - falls back to item.nm
 *    - empty string if no name exists
 * 6. Position - Final tiebreaker using the event's position in its schedule
 *
 * This sort is designed to handle both changed and unchanged events consistently,
 * where unchanged events are those generated in memory from schedules without
 * corresponding changes in Firestore.
 *
 * @example
 * Events will be ordered like:
 * - Feb 1 events:
 *   - Income by category sort:
 *     - Salary (sort: 1) by item sort, then name, then position
 *     - Interest (sort: 2) by item sort, then name, then position
 *   - Expenses by category sort:
 *     - Housing (sort: 1) by item sort, then name, then position
 *     - Utilities (sort: 2) by item sort, then name, then position
 * - Feb 2 events:
 *   - Income by category sort...
 *   - Expenses by category sort...
 *
 * @param events - Array of item events to sort
 * @returns New sorted array of item events
 */
function sortItemEvents(events: ItemEvent[]): ItemEvent[] {
  return events.sort((a, b) => {
    // First compare by date only
    const dateComparison = DateUtils.compareTimestampDates(a.payOn, b.payOn);
    if (dateComparison !== 0) {
      return dateComparison;
    }

    // For events on same date, income should ALWAYS come before expenses
    const aType = a.item.category.typ || '';
    const bType = b.item.category.typ || '';
    if (aType === INCOME_CATEGORY && bType !== INCOME_CATEGORY) return -1;
    if (bType === INCOME_CATEGORY && aType !== INCOME_CATEGORY) return 1;

    // Use item sort, which is overriden by item event change sort
    const itemSortComparison = (a.sort ?? 0) - (b.sort ?? 0);
    if (itemSortComparison !== 0) {
      return itemSortComparison;
    }

    // If same category type, use category sort order
    const categorySortComparison =
      (a.item.category.sort ?? 0) - (b.item.category.sort ?? 0);
    if (categorySortComparison !== 0) {
      return categorySortComparison;
    }

    // Use name comparison
    const aName = (a.change?.nm || a.nm || '').toLowerCase();
    const bName = (b.change?.nm || b.nm || '').toLowerCase();
    const nameComparison = aName.localeCompare(bName);
    if (nameComparison !== 0) {
      return nameComparison;
    }

    // Use position as final tiebreaker
    return a.pos - b.pos;
  });
}

/**
 * Gets header information for an event based on header type
 */
function getHeaderInfo(
  event: ItemEvent,
  headerType: number,
  incomeDates?: Set<string>,
): HeaderInfo | null {
  const date = event.payOn.toDate();
  const nm = DateUtils.getGroupHeaderTitle(date, headerType);

  switch (headerType) {
    case PlannerHeaderType.Month: {
      return {
        id: `month-${date.getTime()}`,
        nm,
      };
    }
    case PlannerHeaderType.Week: {
      return {
        id: `week-${date.getTime()}`,
        nm,
      };
    }
    case PlannerHeaderType.PayPeriod: {
      // For pay periods, create a header when:
      // 1. The current event is income, OR
      // 2. The current event date matches an income date (expense on same day as income)
      const dateKey = date.toDateString();
      if (event.item.category.typ === INCOME_CATEGORY || 
          (incomeDates && incomeDates.has(dateKey))) {
        return {
          id: `pay-${date.getTime()}`,
          nm,
        };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Utility functions for testing and validation
 */
export const ItemEventCalculatorUtils = {
  /**
   * Validates a schedule configuration
   */
  validateSchedule(schedule: Schedule): string[] {
    const errors: string[] = [];

    if (schedule.rep) {
      // Validate repeating schedule
      if (schedule.weekly && (!schedule.dys || schedule.dys.length === 0)) {
        errors.push('Weekly schedule must specify days');
      }
      if (!schedule.weekly && (!schedule.dts || schedule.dts.length === 0)) {
        errors.push('Monthly schedule must specify dates');
      }
      if (schedule.evy !== undefined && schedule.evy < 1) {
        errors.push('Schedule interval must be at least 1');
      }
    } else {
      // Validate one-time schedule
      if (!schedule.on) {
        errors.push('One-time schedule must specify a date');
      }
    }

    if (schedule.amt === undefined || schedule.amt === null) {
      errors.push('Schedule must specify an amount');
    }

    return errors;
  },

  /**
   * Gets the next occurrence date for a schedule
   */
  getNextOccurrence(schedule: Schedule, after: Date = DateUtils.toDateAtNoonUTC(new Date())): Date | null {
    if (!schedule.rep) {
      const onDate = schedule.on?.toDate();
      return onDate && onDate > after ? onDate : null;
    }

    // Normalize to noon UTC to avoid timezone issues
    const startDate = DateUtils.toDateAtNoonUTC(after);

    if (schedule.weekly && schedule.dys?.length) {
      const currentDay = startDate.getDay();
      const weekDays = [...schedule.dys].sort((a, b) => a - b);

      let nextDay = weekDays.find((d) => d - 1 > currentDay);
      if (!nextDay) {
        nextDay = weekDays[0];
        startDate.setDate(
          startDate.getDate() + (DAYS_IN_WEEK - currentDay) + (nextDay - 1),
        );
      } else {
        startDate.setDate(startDate.getDate() + (nextDay - 1 - currentDay));
      }

      return startDate;
    }

    if (!schedule.weekly && schedule.dts?.length) {
      const currentDate = startDate.getDate();
      const monthDates = [...schedule.dts].sort((a, b) => a - b);

      let nextDate = monthDates.find((d) => {
        if (DateUtils.isLastDayIndicator(d)) {
          // Special case: last day of month
          const lastDay = DateUtils.getLastDayOfMonthNumber(startDate);
          return lastDay > currentDate;
        }
        return d > currentDate;
      });

      if (!nextDate) {
        nextDate = monthDates[0];
        // Fix: Set to day 1 before incrementing month to avoid JavaScript Date behavior
        // where setting month on day 31 can skip months (e.g., Jan 31 -> Mar 2)
        startDate.setDate(1);
        startDate.setMonth(startDate.getMonth() + 1);
      }

      // Use DateUtils to set the day properly
      return DateUtils.setDayOfMonth(startDate, nextDate);
    }

    return null;
  },

  /**
   * Summarizes events by category
   */
  summarizeEventsByCategory(
    events: ItemEvent[],
  ): Record<string, { amount: number; count: number }> {
    return events.reduce(
      (summary, event) => {
        if (!event.item.category.id) return summary;

        const categoryId = event.item.category.id;
        if (!summary[categoryId]) {
          summary[categoryId] = { amount: 0, count: 0 };
        }
        summary[categoryId].amount += event.amt;
        summary[categoryId].count += 1;
        return summary;
      },
      {} as Record<string, { amount: number; count: number }>,
    );
  },
};
