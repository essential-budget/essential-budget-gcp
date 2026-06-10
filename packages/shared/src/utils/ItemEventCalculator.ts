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
 * Balance Calculations (via calculateRunningTotals utility):
 * - Running totals calculated separately by consumers after filtering
 * - Handles income vs expense calculations
 * - All calculations performed in cents for accuracy
 *
 * Additional Features:
 * - Timezone-safe date handling
 * - Proper sorting of mixed income/expense items
 * - Configurable forecast period
 * - Optional grouping headers
 * - Comprehensive validation and error checking
 *
 * @example
 * ```typescript
 * // Calculate forecast months from years setting using getEffectiveForecastMonths()
 * const events = calculateItemEvents({
 *   items: budgetItems,
 *   accounts: userAccounts,
 *   categories: itemCategories,
 *   settings: { plnHd: PlannerHeaderType.Month },
 *   forecastMonths: 12 // 1 year of forecast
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
  TRANSFER_CATEGORY,
} from '../types/budget-tracker';
import { DateUtils, TimeUnit } from '../utils/DateUtils';

// Type Definitions
type GridItemEvent = ItemEvent | ItemEventHeader;

interface ItemEventInfo {
  item: Item;
  schedule: Schedule;
  dueOn: Date;
}

interface CalculateItemEventsParams {
  items: Item[];
  changes: ItemEventChange[];
  accounts: Account[];
  categories: Category[];
  settings?: {
    plnHd?: number; // PlannerHeaderType
  };
  forecastMonths?: number;
}

interface HeaderInfo {
  id: string;
  nm: string;
}

/**
 * Gets the effective amount for an ItemEvent, considering tracking items with transactions.
 * For tracking items, returns the greater of budgeted amount or actual transaction total.
 * Preserves the sign (positive for income, negative for expense).
 *
 * NOTE: Production code reads `event.effAmt` directly (populated once by
 * `createEvent`); this helper is exported only for the unit tests that
 * predate the cached field, and for `addPlannerHeaders` which runs on
 * already-filtered events where the math is identical. Don't introduce
 * new production callers — read the cached field instead.
 */
export const getEffectiveAmount = (event: ItemEvent): number => {
  let amount = event.change?.amt ?? event.amt;

  if (event.item.trk && event.change?.txs && event.change.txs.length > 0) {
    const transactionTotal = event.change.txs.reduce(
      (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
      0,
    );
    const budgetedAmount = Math.abs(amount);
    amount = Math.sign(amount) * Math.max(budgetedAmount, transactionTotal);
  }

  return amount;
};

/**
 * Returns the remaining future balance impact for an ItemEvent — the amount
 * that has NOT yet been applied to `account.bal`.
 *
 * Why this is different from `getEffectiveAmount`:
 *   `transactions.amount` rows on a `change.txs` array have ALREADY been
 *   applied to `account.bal` at insert time (see
 *   accountRepository.applyTransactionBalanceImpact). Forward-projecting the
 *   full budgeted amount on top of `account.bal` would double-count the
 *   already-applied transactions. This function returns just the *unspent*
 *   portion of the budget — what the running balance still has to absorb.
 *
 * Rules (preserves sign of the original amount):
 *   - No transactions on the event → full budgeted amount (unchanged).
 *   - Transactions whose absolute total ≥ budget → 0 (nothing left to project).
 *   - Transactions whose absolute total < budget → budget − transaction_total.
 *
 * NOTE: Production code reads `event.remAmt` directly (populated once by
 * `createEvent`); this helper is exported only for unit tests. Don't
 * introduce new production callers — read the cached field instead.
 */
export const getRemainingProjectionAmount = (event: ItemEvent): number => {
  const amount = event.change?.amt ?? event.amt;
  const txs = event.change?.txs;

  if (!txs || txs.length === 0) return amount;

  const transactionTotal = txs.reduce(
    (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
    0,
  );
  const budgetedAmount = Math.abs(amount);
  const remaining = Math.max(0, budgetedAmount - transactionTotal);
  return Math.sign(amount) * remaining;
};

/**
 * Main function to calculate item events based on schedules.
 * Returns ItemEvent[] without headers - use addPlannerHeaders() to add headers for display.
 * All monetary calculations are performed in lowest currency unit (cents, etc.) for precision.
 */
export const calculateItemEvents = ({
  items,
  changes,
  accounts,
  categories,
  forecastMonths = 12, // Default to 1 year; callers should use getEffectiveForecastMonths(years)
}: Omit<CalculateItemEventsParams, 'settings'>): ItemEvent[] => {
  if (!items?.length) {
    return [];
  }

  let itemEvents: ItemEvent[] = [];

  // Calculate end of forecast period by adding months to today
  const today = DateUtils.toDateAtNoon(new Date());
  const endOfForecast = DateUtils.addTime(
    today,
    forecastMonths,
    TimeUnit.Month,
  );

  // Process each item
  // Use a shallow copy to avoid mutating the original array order
  [...items]
    .sort((a, b) => a.nm.localeCompare(b.nm))
    .forEach((item, sort) => {
      // Note: We used to mutate item.sort here (item.sort = sort), but that
      // modified the shared state objects, breaking the custom sort order in other views.
      // Instead, we now pass the alphabetical sort index to createEvent directly.

      const itemEventInfos: ItemEventInfo[] = generateEventInfos(
        item,
        endOfForecast,
      );

      // Track position per-schedule (schedule ID -> current position)
      const schedulePositions = new Map<string, number>();

      // Create final item events with schedule-local position numbers
      for (const info of itemEventInfos) {
        const scheduleId = info.schedule.id;

        // Get and increment the schedule-local position (raw, 1-based)
        const rawPos = (schedulePositions.get(scheduleId) || 0) + 1;
        schedulePositions.set(scheduleId, rawPos);

        // Apply starting position offset for display
        // Formula: startPos + rawPos - 1 (e.g., startPos=5, rawPos=1 -> displayPos=5)
        const startPos = info.schedule.startPos || 1;
        const displayPos = startPos + rawPos - 1;

        // Check if this event is deleted or resolved
        // del and res arrays store displayPos values (the position sent to/from the API)
        const deleted = info.schedule.del?.includes(displayPos);
        const resolved = info.schedule.res?.includes(displayPos);

        // Skip deleted events, but include resolved events (with sts='R')
        // Resolved events are needed by charts to anchor pay period boundaries
        // PlannerGrid and PlannerCalendar filter them out since they're shown via history
        if (!deleted) {
          // Find change by schedule ID and DISPLAY position (position in changes reflects display position)
          const change = changes.find(
            (c) => c.schId === scheduleId && c.pos === displayPos,
          );
          const event = createEvent(
            item,
            info.schedule,
            info.dueOn,
            displayPos,
            sort,
            change,
            accounts,
            categories,
            resolved,
          );
          event.change = change;
          itemEvents.push(event);
        }
      }
    });

  // Sort all events
  itemEvents = sortItemEvents(itemEvents);

  // Set index on each event (running totals calculated separately by consumers)
  itemEvents.forEach((event, index) => {
    event.index = index;
  });

  return itemEvents;
};

/**
 * Calculates running totals for a set of events.
 * Call this after filtering events (e.g., removing resolved events for planner display)
 * to ensure running balances are correct for the displayed events.
 *
 * @param events - ItemEvent[] to calculate totals for (should already be sorted)
 * @param accounts - Account[] with starting balances
 * @returns The same events array with updated totals (mutates in place for performance)
 */
export const calculateRunningTotals = (
  events: ItemEvent[],
  accounts: Account[],
): ItemEvent[] => {
  if (!events.length || !accounts.length) {
    return events;
  }

  // Initialize totals from account starting balances
  const totals = accounts.map((act) => ({
    id: act.id,
    nm: act.nm,
    bal: act.bal,
  }));

  events.forEach((event, index) => {
    const accountIndex = accounts.findIndex(
      (a) => a.id === event.item.account.id,
    );

    // Use the cached remaining-projection amount: transactions already
    // inserted on this event were applied to account.bal at insert time,
    // so projecting the full budgeted amount forward would double-count.
    // For events without transactions, remAmt equals the full budgeted
    // amount (`event.amt`).
    const amount = event.remAmt;

    // Update account balance(s) based on category type
    if (event.item.category.typ === 'T') {
      // Transfer: Update TWO accounts (debit source, credit destination)
      const sourceAccountIndex = accountIndex;
      const destAccountIndex = event.item.xfr
        ? accounts.findIndex((a) => a.id === event.item.xfr)
        : -1;

      if (sourceAccountIndex !== -1) {
        totals[sourceAccountIndex].bal -= amount;
      }
      if (destAccountIndex !== -1) {
        totals[destAccountIndex].bal += amount;
      }
    } else {
      // Income/Expense: Update ONE account
      if (accountIndex !== -1) {
        totals[accountIndex].bal +=
          event.item.category.typ === INCOME_CATEGORY ? amount : -amount;
      }
    }

    event.index = index;
    event.totals = totals.map((total) => ({ ...total }));
  });

  return events;
};

/**
 * Adds planner headers to a list of item events for display in PlannerGrid.
 * Headers group events by time period (month, week, pay period, etc.) and show totals.
 *
 * IMPORTANT: Filter out resolved events and call calculateRunningTotals() BEFORE
 * calling this function to ensure header totals and running balances are correct.
 *
 * @param events - ItemEvent[] (should be pre-filtered to exclude resolved events)
 * @param headerType - PlannerHeaderType enum value
 * @returns GridItemEvent[] with headers inserted
 */
export const addPlannerHeaders = (
  events: ItemEvent[],
  headerType: number,
): GridItemEvent[] => {
  if (!events.length || headerType === PlannerHeaderType.None) {
    return events;
  }

  const result: GridItemEvent[] = [];
  let currentHeader: ItemEventHeader | undefined;

  // For pay periods, pre-identify all income event dates
  let incomeDates: Set<string> | undefined;
  if (headerType === PlannerHeaderType.PayPeriod) {
    incomeDates = new Set<string>();
    events.forEach((event) => {
      if (event.item.category.typ === INCOME_CATEGORY) {
        const dateKey = event.payOn.toDateString();
        incomeDates!.add(dateKey);
      }
    });
  }

  events.forEach((event) => {
    const headerInfo = getHeaderInfo(event, headerType, incomeDates);

    if (headerInfo && (!currentHeader || currentHeader.nm !== headerInfo.nm)) {
      // Finalize previous header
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

      result.push(currentHeader);
    }

    // Update header totals
    if (currentHeader) {
      const amount = getEffectiveAmount(event);

      if (event.item.category.typ === INCOME_CATEGORY) {
        currentHeader.inc += amount;
      } else if (event.item.category.typ === 'E') {
        // Only count Expenses, NOT Transfers
        currentHeader.exp -= amount;
      }
      // Transfers (typ === 'T') don't affect budget totals
    }

    result.push(event);
  });

  // Finalize last header
  if (currentHeader) {
    currentHeader.diff = currentHeader.inc + currentHeader.exp;
  }

  return result;
};

/**
 * Creates a single event instance with proper handling of changes and status
 */
function createEvent(
  item: Item,
  schedule: Schedule,
  dueDate: Date,
  position: number,
  computedSort: number,
  change?: ItemEventChange,
  accounts?: Account[],
  categories?: Category[],
  isResolved?: boolean,
): ItemEvent {
  // Resolve account and category objects from their IDs
  const account = accounts?.find((a) => a.id === item.act);
  const category = categories?.find((c) => c.id === item.cat);

  // Validate that account and category were found
  if (!account) {
    console.error(
      `[ItemEventCalculator] Account not found for item "${item.nm}" (ID: ${item.id}). ` +
        `Item references account ID "${item.act}" but it was not found in accounts array. ` +
        `Available account IDs: ${
          accounts?.map((a) => a.id).join(', ') || 'none'
        }`,
    );
    throw new Error(
      `Cannot create event for item "${item.nm}": Account with ID "${item.act}" not found`,
    );
  }

  if (!category) {
    console.error(
      `[ItemEventCalculator] Category not found for item "${item.nm}" (ID: ${item.id}). ` +
        `Item references category ID "${item.cat}" but it was not found in categories array. ` +
        `Available category IDs: ${
          categories?.map((c) => c.id).join(', ') || 'none'
        }`,
    );
    throw new Error(
      `Cannot create event for item "${item.nm}": Category with ID "${item.cat}" not found`,
    );
  }

  // Create a properly resolved item with full account and category objects
  const resolvedItem: Item = {
    ...item,
    account,
    category,
  };

  const event: ItemEvent = {
    header: false,
    id: `${item.id}-${schedule.id}-${position}`,
    index: 0,
    schId: schedule.id,
    pos: position,
    nm: item.nm,
    displayName: `${item.nm} (${position})`,
    des: item.des,
    sort: computedSort,
    amt: schedule.amt, // Already in cents
    // effAmt / remAmt / actAmt / txTotal are recomputed below after the
    // change is applied. See item-event.schema.ts for the contract.
    effAmt: schedule.amt,
    remAmt: schedule.amt,
    actAmt: schedule.amt,
    txTotal: 0,
    sts: isResolved ? ItemEventStatus.Resolved : ItemEventStatus.Scheduled,
    adj: 0,
    totals: [],
    dueOn: dueDate,
    payOn: dueDate,
    item: resolvedItem,
    schedule,
    change,
  };

  // Calculate period for tracking items
  if (item.trk) {
    const period = calculatePeriodForTrackingEvent(schedule, dueDate);
    if (period) {
      event.periodStart = period.start;
      event.periodEnd = period.end;
    }
  }

  // Apply any existing changes
  if (change) {
    if (change.nm) {
      event.nm = change.nm;
      event.displayName = `${change.nm} (${position})`;
    }
    if (change.des) event.des = change.des;
    if (change.amt !== undefined) {
      event.amt = change.amt;
    }

    if (change.sort !== undefined) {
      event.sort = change.sort;
    }
    // Don't let change override resolved status - resolved events must stay 'R'
    // (change record may not be deleted yet due to SSE race condition)
    if (change.sts && !isResolved) {
      event.sts = change.sts;
    }
    if (change.payOn) {
      // Ensure payOn is a Date object (API returns string)
      event.payOn = DateUtils.toDateAtNoon(change.payOn);
      event.adj = DateUtils.getDaysDifference(event.payOn, event.dueOn);
    }
    if (change.pdOn) {
      // Ensure pdOn is a Date object (API returns string)
      event.pdOn =
        typeof change.pdOn === 'string' ? new Date(change.pdOn) : change.pdOn;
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

  // Compute the derived amount fields after `change.amt` and `change.txs`
  // are settled. Single source of truth for the "what does this event
  // represent" math used by the planner Amount cell, the calendar, charts,
  // exports, and the running-balance projection. Field semantics live on
  // ItemEventSchema; the rules are:
  //   txTotal = Σ|tx.amount|, unsigned (0 if no txs)
  //   effAmt  = sign × max(|amt|, txTotal)         when tracking & has txs
  //           = amt                                otherwise
  //   remAmt  = sign × max(0, |amt| − txTotal)     when tracking & has txs
  //           = amt                                otherwise
  //   actAmt  = remAmt                             (unresolved branch only;
  //                                                 resolved events get
  //                                                 actAmt overwritten by
  //                                                 the history merge layer)
  const txs = change?.txs;
  const txTotal =
    txs && txs.length > 0
      ? txs.reduce(
          (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
          0,
        )
      : 0;
  const budgetedMagnitude = Math.abs(event.amt);
  const sign = Math.sign(event.amt) || 1;
  event.txTotal = txTotal;
  event.effAmt =
    item.trk && txTotal > 0
      ? sign * Math.max(budgetedMagnitude, txTotal)
      : event.amt;
  event.remAmt =
    item.trk && txTotal > 0
      ? sign * Math.max(0, budgetedMagnitude - txTotal)
      : event.amt;
  // Unresolved → actAmt = remAmt (the future expected impact).
  // Resolved events from history have actAmt overwritten in the merge
  // layer to the actual `history.amt`.
  event.actAmt = event.remAmt;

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
      if (schedule.on) {
        const dueOn = DateUtils.toDateAtNoon(schedule.on);
        if (dueOn <= endOfForecast) {
          itemEventInfos.push({
            item,
            schedule,
            dueOn,
          });
        }
      }
      return;
    }

    // Handle repeating occurrences
    const increment = schedule.evy || 1;
    // Ensure dates are at noon UTC to avoid timezone issues
    const begDate = schedule.beg
      ? DateUtils.toDateAtNoon(schedule.beg)
      : DateUtils.toDateAtNoon(new Date());
    const endDate = schedule.end
      ? DateUtils.toDateAtNoon(schedule.end)
      : endOfForecast;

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
  const currentDate = new Date(DateUtils.toDateAtNoon(begDate));
  let isFirstWeek = true;

  while (currentDate <= endDate) {
    weekDays.forEach((day) => {
      if (isFirstWeek && day - 1 < begDate.getDay()) {
        return;
      }

      const dueOn = new Date(currentDate);
      dueOn.setDate(dueOn.getDate() - dueOn.getDay() + (day - 1));
      // Normalize to noon UTC
      const normalizedDueOn = DateUtils.toDateAtNoon(dueOn);

      if (normalizedDueOn <= endDate && normalizedDueOn >= begDate) {
        itemEventInfos.push({
          item,
          schedule,
          dueOn: normalizedDueOn,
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
  const iterDate = new Date(DateUtils.toDateAtNoon(begDate));
  let isFirstMonth = true;

  while (iterDate <= endDate) {
    monthDates.forEach((day) => {
      if (
        isFirstMonth &&
        day < begDate.getDate() &&
        !DateUtils.isLastDayIndicator(day)
      ) {
        return;
      }

      // setDayOfMonth already returns noon UTC
      const dueOn = DateUtils.setDayOfMonth(iterDate, day);

      if (dueOn <= endDate && dueOn >= begDate) {
        itemEventInfos.push({
          item,
          schedule,
          dueOn: dueOn,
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
 * corresponding changes.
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
    const dateComparison = DateUtils.compare(a.payOn, b.payOn);
    if (dateComparison !== 0) {
      return dateComparison;
    }

    // Sort by type: Income (0), Transfer (1), Expense/Other (2)
    const getPriority = (type: string) => {
      if (type === INCOME_CATEGORY) return 0;
      if (type === TRANSFER_CATEGORY) return 1;
      return 2;
    };

    const aType = a.item.category.typ || '';
    const bType = b.item.category.typ || '';
    const typeComparison = getPriority(aType) - getPriority(bType);

    if (typeComparison !== 0) {
      return typeComparison;
    }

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
  const date = event.payOn;

  // Defensive check for invalid dates
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) {
    console.error('[getHeaderInfo] Invalid payOn date for event:', {
      eventId: event.id,
      itemId: event.item?.id,
      pos: event.pos,
      payOn: event.payOn,
      change: event.change
        ? { payOn: event.change.payOn, sort: event.change.sort }
        : null,
    });
    return null;
  }

  const nm = DateUtils.getGroupHeaderTitle(date, headerType);

  switch (headerType) {
    case PlannerHeaderType.None:
      return null;

    case PlannerHeaderType.Month:
      return {
        id: `month-${date.getTime()}`,
        nm,
      };

    case PlannerHeaderType.Week:
      return {
        id: `week-${date.getTime()}`,
        nm,
      };

    case PlannerHeaderType.PayPeriod: {
      // For pay periods, create a header when:
      // 1. The current event is income, OR
      // 2. The current event date matches an income date (expense on same day as income)
      const dateKey = date.toDateString();
      const isIncome = event.item.category.typ === INCOME_CATEGORY;
      const hasIncomeDateMatch = incomeDates && incomeDates.has(dateKey);

      if (isIncome || hasIncomeDateMatch) {
        return {
          id: `pay-${date.getTime()}`,
          nm,
        };
      }
      return null;
    }

    case PlannerHeaderType.Quarterly:
      return {
        id: `quarter-${date.getTime()}`,
        nm,
      };

    case PlannerHeaderType.Yearly:
      return {
        id: `year-${date.getTime()}`,
        nm,
      };

    default:
      return null;
  }
}

/**
 * Calculates the period (date range) for a tracking item event
 * Period starts on the event date and ends the day before the next scheduled occurrence
 * @param schedule - The schedule configuration
 * @param dueDate - The due date of the event (start of period)
 * @returns Object with start and end ISO date strings, or null if not applicable
 */
function calculatePeriodForTrackingEvent(
  schedule: Schedule,
  dueDate: Date,
): { start: string; end: string } | null {
  // Normalize the date to noon UTC to avoid timezone issues
  const eventDate = DateUtils.toDateAtNoon(dueDate);
  const eventDateISO = DateUtils.toISO(eventDate).split('T')[0];

  // For non-repeating schedules, use the schedule's end date if set, otherwise the single day
  if (!schedule.rep) {
    // If schedule has an explicit end date (for tracking), use it as the period end
    if (schedule.hasEnd && schedule.end) {
      const periodEndDate = DateUtils.toDateAtNoon(schedule.end);
      return {
        start: eventDateISO,
        end: DateUtils.toISO(periodEndDate).split('T')[0],
      };
    }
    // Fallback to single day period
    return {
      start: eventDateISO,
      end: eventDateISO,
    };
  }

  const evy = schedule.evy || 1;

  // Weekly schedules - period starts on event date and extends to day before next occurrence
  if (schedule.weekly) {
    const daysInPeriod = evy * 7;
    // Period ends the day before the next occurrence
    const periodEndDate = DateUtils.addTime(
      eventDate,
      daysInPeriod - 1,
      TimeUnit.Day,
    );
    return {
      start: eventDateISO,
      end: DateUtils.toISO(periodEndDate).split('T')[0],
    };
  }

  // Monthly schedules
  if (!schedule.weekly) {
    if (schedule.dts && schedule.dts.length === 1) {
      // Single day per month schedule
      const dayOfMonth = schedule.dts[0];

      // Calculate next occurrence date
      let nextOccurrence = new Date(eventDate);
      nextOccurrence.setMonth(nextOccurrence.getMonth() + evy);

      // Handle last day of month (32)
      if (DateUtils.isLastDayIndicator(dayOfMonth)) {
        nextOccurrence = DateUtils.getLastDayOfMonth(nextOccurrence);
      } else {
        // Set to the specific day, adjusting for months with fewer days
        const lastDayOfNextMonth =
          DateUtils.getLastDayOfMonthNumber(nextOccurrence);
        nextOccurrence.setDate(Math.min(dayOfMonth, lastDayOfNextMonth));
      }

      // Period ends the day before next occurrence
      const periodEndDate = DateUtils.addTime(nextOccurrence, -1, TimeUnit.Day);
      return {
        start: eventDateISO,
        end: DateUtils.toISO(periodEndDate).split('T')[0],
      };
    } else {
      // Multiple days per month or no specific days - use month boundaries
      // For simplicity, treat as full month periods
      if (evy === 1) {
        // Monthly - use calendar month
        const monthRange = DateUtils.getMonthDateRange(eventDate);
        return {
          start: DateUtils.toISO(monthRange.start).split('T')[0],
          end: DateUtils.toISO(monthRange.end).split('T')[0],
        };
      } else {
        // Every N months - period extends N months minus 1 day
        const nextOccurrence = new Date(eventDate);
        nextOccurrence.setMonth(nextOccurrence.getMonth() + evy);
        const periodEndDate = DateUtils.addTime(
          nextOccurrence,
          -1,
          TimeUnit.Day,
        );
        return {
          start: eventDateISO,
          end: DateUtils.toISO(periodEndDate).split('T')[0],
        };
      }
    }
  }

  return null;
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
  getNextOccurrence(
    schedule: Schedule,
    after: Date = DateUtils.toDateAtNoon(new Date()),
  ): Date | null {
    if (!schedule.rep) {
      const onDate = schedule.on;
      return onDate && onDate > after ? onDate : null;
    }

    // Normalize to noon UTC to avoid timezone issues
    const startDate = DateUtils.toDateAtNoon(after);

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
