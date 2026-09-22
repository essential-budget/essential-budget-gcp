/**
 * FlowEventCalculator - Advanced scheduling and event generation utility for budgeting applications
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
 * Balance Calculations (via calculateFlowRunningTotals utility):
 * - Running totals calculated separately by consumers after filtering
 * - Handles income vs expense calculations
 * - All calculations performed in cents for accuracy
 *
 * Additional Features:
 * - Timezone-safe date handling
 * - Proper sorting of mixed income/expense flows
 * - Configurable forecast period
 * - Optional grouping headers
 * - Comprehensive validation and error checking
 *
 * @example
 * ```typescript
 * // Calculate forecast months from years setting using getEffectiveForecastMonths()
 * const events = calculateFlowEvents({
 *   flows: budgetFlows,
 *   accounts: userAccounts,
 *   categories: itemCategories,
 *   settings: { plnHd: PlannerHeaderType.Month },
 *   forecastMonths: 12 // 1 year of forecast
 * });
 * ```
 */
import {
  Flow,
  Account,
  Category,
  Schedule,
  FlowEvent,
  FlowEventHeader,
  PlannerHeaderType,
  FlowEventChange,
  INCOME_CATEGORY,
  DAYS_IN_WEEK,
  FlowEventStatus,
  formatFlowEventStatus,
  TRANSFER_CATEGORY,
} from '../types/budget-tracker';
import { DateUtils, TimeUnit } from '../utils/DateUtils';

// Type Definitions
type GridFlowEvent = FlowEvent | FlowEventHeader;

interface FlowEventInfo {
  item: Flow;
  schedule: Schedule;
  dueOn: Date;
}

interface CalculateFlowEventsParams {
  flows: Flow[];
  changes: FlowEventChange[];
  accounts: Account[];
  categories: Category[];
  settings?: {
    plnHd?: number; // PlannerHeaderType
  };
  forecastMonths?: number;
  /**
   * Optional inclusive lower bound. When set, occurrences whose due date is
   * before this date are NOT built into events, while the per-schedule
   * position counter still advances across them so displayPos (and thus
   * change/resolve/delete matching) stays correct. Forward-only callers like
   * the bill-due digest use this to avoid regenerating each schedule's full
   * history. Omit it (the default) to generate from each schedule's start,
   * which the planner, charts, and receipt matching require - they need past
   * occurrences and position-anchored history.
   */
  startDate?: Date;
}

interface HeaderInfo {
  id: string;
  nm: string;
}

/**
 * Gets the effective amount for a FlowEvent, considering tracking flows with transactions.
 * For tracking flows, returns the greater of budgeted amount or actual transaction total.
 * Preserves the sign (positive for income, negative for expense).
 *
 * NOTE: Production code reads `event.effAmt` directly (populated once by
 * `createEvent`); this helper is exported only for the unit tests that
 * predate the cached field, and for `addFlowPlannerHeaders` which runs on
 * already-filtered events where the math is identical. Don't introduce
 * new production callers — read the cached field instead.
 */
export const getEffectiveAmount = (event: FlowEvent): number => {
  let amount = event.change?.amt ?? event.amt;

  if (event.change?.txs && event.change.txs.length > 0) {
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
 * Main function to calculate flow events based on schedules.
 * Returns FlowEvent[] without headers - use addFlowPlannerHeaders() to add headers for display.
 * All monetary calculations are performed in lowest currency unit (cents, etc.) for precision.
 */
export const calculateFlowEvents = ({
  flows,
  changes,
  accounts,
  categories,
  forecastMonths = 12, // Default to 1 year; callers should use getEffectiveForecastMonths(years)
  startDate,
}: Omit<CalculateFlowEventsParams, 'settings'>): FlowEvent[] => {
  if (!flows?.length) {
    return [];
  }

  let flowEvents: FlowEvent[] = [];

  // Calculate end of forecast period by adding months to today
  const today = DateUtils.toDateAtNoon(new Date());
  const endOfForecast = DateUtils.addTime(
    today,
    forecastMonths,
    TimeUnit.Month,
  );

  // Optional inclusive lower bound, normalized to noon UTC to match the
  // normalized dueOn values. Occurrences before this are skipped in the loop
  // below AFTER the position counter advances, so positions stay correct.
  const startFloor = startDate ? DateUtils.toDateAtNoon(startDate) : undefined;

  // Process each flow
  // Use a shallow copy to avoid mutating the original array order
  [...flows]
    .sort((a, b) => a.nm.localeCompare(b.nm))
    .forEach((item, sort) => {
      // Note: We used to mutate item.sort here (item.sort = sort), but that
      // modified the shared state objects, breaking the custom sort order in other views.
      // Instead, we now pass the alphabetical sort index to createEvent directly.

      const flowEventInfos: FlowEventInfo[] = generateEventInfos(
        item,
        endOfForecast,
      );

      // Track position per-schedule (schedule ID -> current position)
      const schedulePositions = new Map<string, number>();

      // Create final flow events with schedule-local position numbers
      for (const info of flowEventInfos) {
        const scheduleId = info.schedule.id;

        // Get and increment the schedule-local position (raw, 1-based)
        const rawPos = (schedulePositions.get(scheduleId) || 0) + 1;
        schedulePositions.set(scheduleId, rawPos);

        // startDate floor: skip building events before the window, but only
        // AFTER advancing the position counter above, so displayPos (and the
        // del/res/change matching that depends on it) stays correct.
        if (startFloor && info.dueOn < startFloor) {
          continue;
        }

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
          flowEvents.push(event);
        }
      }
    });

  // Sort all events
  flowEvents = sortFlowEvents(flowEvents);

  // Set index on each event (running totals calculated separately by consumers)
  flowEvents.forEach((event, index) => {
    event.index = index;
  });

  return flowEvents;
};

/**
 * Calculates running totals for a set of events.
 * Call this after filtering events (e.g., removing resolved events for planner display)
 * to ensure running balances are correct for the displayed events.
 *
 * @param events - FlowEvent[] to calculate totals for (should already be sorted)
 * @param accounts - Account[] with starting balances
 * @returns The same events array with updated totals (mutates in place for performance)
 */
/** Running balance for one event. Deferred receipt rows are not in the
 * account balance yet, so remAmt (which treats every transaction as already
 * applied) would drop them from the projection. */
export function projectedRunningAmount(event: FlowEvent): number {
  const txs = event.change?.txs ?? [];
  const deferredRows = txs.filter(
    (tx: { amount: number; def?: boolean }) => tx.def === true,
  );
  if (deferredRows.length === 0) return event.remAmt;
  const planned = Math.abs(event.amt);
  const deferred = deferredRows.reduce(
    (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
    0,
  );
  const applied = txs
    .filter((tx: { def?: boolean }) => tx.def !== true)
    .reduce(
      (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
      0,
    );
  const sign = Math.sign(event.amt) || 1;
  return sign * (Math.max(planned, applied + deferred) - applied);
}

export const calculateFlowRunningTotals = (
  events: FlowEvent[],
  accounts: Account[],
): FlowEvent[] => {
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
    const amount = projectedRunningAmount(event);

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
 * Adds planner headers to a list of flow events for display in PlannerGrid.
 * Headers group events by time period (month, week, pay period, etc.) and show totals.
 *
 * IMPORTANT: Filter out resolved events and call calculateFlowRunningTotals() BEFORE
 * calling this function to ensure header totals and running balances are correct.
 *
 * @param events - FlowEvent[] (should be pre-filtered to exclude resolved events)
 * @param headerType - PlannerHeaderType enum value
 * @returns GridFlowEvent[] with headers inserted
 */
export const addFlowPlannerHeaders = (
  events: FlowEvent[],
  headerType: number,
): GridFlowEvent[] => {
  if (!events.length || headerType === PlannerHeaderType.None) {
    return events;
  }

  const result: GridFlowEvent[] = [];
  let currentHeader: FlowEventHeader | undefined;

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
  item: Flow,
  schedule: Schedule,
  dueDate: Date,
  position: number,
  computedSort: number,
  change?: FlowEventChange,
  accounts?: Account[],
  categories?: Category[],
  isResolved?: boolean,
): FlowEvent {
  // Resolve account and category objects from their IDs
  const account = accounts?.find((a) => a.id === item.act);
  const category = categories?.find((c) => c.id === item.cat);

  // Validate that account and category were found
  if (!account) {
    console.error(
      `[FlowEventCalculator] Account not found for item "${item.nm}" (ID: ${item.id}). ` +
        `Flow references account ID "${item.act}" but it was not found in accounts array. ` +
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
      `[FlowEventCalculator] Category not found for item "${item.nm}" (ID: ${item.id}). ` +
        `Flow references category ID "${item.cat}" but it was not found in categories array. ` +
        `Available category IDs: ${
          categories?.map((c) => c.id).join(', ') || 'none'
        }`,
    );
    throw new Error(
      `Cannot create event for item "${item.nm}": Category with ID "${item.cat}" not found`,
    );
  }

  // Create a properly resolved item with full account and category objects
  const resolvedItem: Flow = {
    ...item,
    account,
    category,
  };

  const event: FlowEvent = {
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
    // change is applied. See flow-event.schema.ts for the contract.
    effAmt: schedule.amt,
    remAmt: schedule.amt,
    actAmt: schedule.amt,
    txTotal: 0,
    sts: isResolved ? FlowEventStatus.Resolved : FlowEventStatus.Scheduled,
    adj: 0,
    totals: [],
    dueOn: dueDate,
    payOn: dueDate,
    item: resolvedItem,
    schedule,
    change,
  };

  // A flow marked Due Over a Date Range carries the range on each event
  if (item.rng) {
    const period = calculateEventDateRange(schedule, dueDate);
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
  event.stsFormatted = formatFlowEventStatus(event.sts);

  // Compute the derived amount fields after `change.amt` and `change.txs`
  // are settled. Single source of truth for the "what does this event
  // represent" math used by the planner Amount cell, the calendar, charts,
  // exports, and the running-balance projection. Field semantics live on
  // FlowEventSchema; the rules are:
  //   txTotal = Σ|tx.amount|, unsigned (0 if no txs)
  //   effAmt  = sign × max(|amt|, txTotal)         when it has txs
  //           = amt                                otherwise
  //   remAmt  = sign × max(0, |amt| − txTotal)     when it has txs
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
    txTotal > 0 ? sign * Math.max(budgetedMagnitude, txTotal) : event.amt;
  event.remAmt =
    txTotal > 0 ? sign * Math.max(0, budgetedMagnitude - txTotal) : event.amt;
  // Unresolved → actAmt = remAmt (the future expected impact).
  // Resolved events from history have actAmt overwritten in the merge
  // layer to the actual `history.amt`.
  event.actAmt = event.remAmt;

  return event;
}

/**
 * Generates event infos for a flow based on its schedules
 */
function generateEventInfos(item: Flow, endOfForecast: Date): FlowEventInfo[] {
  const flowEventInfos: FlowEventInfo[] = [];

  item.sch.forEach((schedule) => {
    if (!schedule.rep) {
      // Handle one-time occurrences
      if (schedule.on) {
        const dueOn = DateUtils.toDateAtNoon(schedule.on);
        if (dueOn <= endOfForecast) {
          flowEventInfos.push({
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

    if (schedule.weekly && schedule.dys?.length) {
      generateWeeklyEvents(
        flowEventInfos,
        item,
        schedule,
        begDate,
        endDate,
        increment,
        endOfForecast,
      );
    } else if (!schedule.weekly && schedule.dts?.length) {
      generateMonthlyEvents(
        flowEventInfos,
        item,
        schedule,
        begDate,
        endDate,
        increment,
        endOfForecast,
      );
    }
  });

  return flowEventInfos;
}

/**
 * Generates events for weekly schedules
 */
function generateWeeklyEvents(
  flowEventInfos: FlowEventInfo[],
  item: Flow,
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
        flowEventInfos.push({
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
  flowEventInfos: FlowEventInfo[],
  item: Flow,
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
        flowEventInfos.push({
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
 * Sorts flow events by:
 * 1. Date - Groups all events with the same date together using DateUtils.compareTimestampDates
 * 2. Category type - Within each date group:
 *    - Income comes before expenses
 *    - Events without category type are treated as expenses
 * 3. Category sort order - Uses the category.sort value to maintain category grouping
 *    - Falls back to 0 if sort is undefined
 * 4. Flow sort order - Uses the original flow.sort value as tiebreaker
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
 * @param events - Array of flow events to sort
 * @returns New sorted array of flow events
 */
function sortFlowEvents(events: FlowEvent[]): FlowEvent[] {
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

    // Use item sort, which is overriden by flow event change sort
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
  event: FlowEvent,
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
 * Calculates the date range an event covers: from the event date to the day
 * before the next scheduled occurrence (a non-repeating schedule uses its
 * explicit end date when set, otherwise a single day).
 *
 * Two consumers, two meanings:
 *  - display: events of a flow marked Due Over a Date Range (`rng`) carry
 *    this as periodStart/periodEnd, and the planner renders it as the due
 *    range;
 *  - receipt association: the loader backfills the same math onto events
 *    without one, so a receipt's purchase date can select the right event
 *    whatever the flow's display setting is.
 *
 * @param schedule - The schedule configuration
 * @param dueDate - The due date of the event (start of the range)
 * @returns Object with start and end ISO date strings, or null if not applicable
 */
export function calculateEventDateRange(
  schedule: Schedule,
  dueDate: Date,
): { start: string; end: string } | null {
  // Normalize the date to noon UTC to avoid timezone issues
  const eventDate = DateUtils.toDateAtNoon(dueDate);
  const eventDateISO = DateUtils.toISO(eventDate).split('T')[0];

  // For non-repeating schedules, use the schedule's end date if set, otherwise the single day
  if (!schedule.rep) {
    // If schedule has an explicit end date (for a range), use it as the period end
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

  const nextOccurrence = schedule.weekly
    ? nextWeeklyOccurrence(schedule, eventDate)
    : nextMonthlyOccurrence(schedule, eventDate);

  if (!nextOccurrence) return null;

  // The period ends the day before the next occurrence.
  const periodEndDate = DateUtils.addTime(nextOccurrence, -1, TimeUnit.Day);
  return {
    start: eventDateISO,
    end: DateUtils.toISO(periodEndDate).split('T')[0],
  };
}

/**
 * The day of the month a schedule entry lands on in `reference`'s month,
 * clamping a day the month is too short for (and resolving the "last day"
 * sentinel). Mirrors `DateUtils.setDayOfMonth`, which is what the generator
 * uses, so a range can never disagree with the events it describes.
 */
function resolveMonthDay(entry: number, reference: Date): number {
  const lastDay = DateUtils.getLastDayOfMonthNumber(reference);
  return DateUtils.isLastDayIndicator(entry)
    ? lastDay
    : Math.min(entry, lastDay);
}

/**
 * The occurrence a monthly schedule produces after `eventDate`.
 *
 * `generateMonthlyEvents` emits every selected date within an active month,
 * then steps `evy` months, so the next occurrence is the next selected date
 * later in the same month when there is one, and otherwise the first selected
 * date of the next active month.
 */
function nextMonthlyOccurrence(
  schedule: Schedule,
  eventDate: Date,
): Date | null {
  if (!schedule.dts?.length) return null;

  const evy = schedule.evy || 1;
  const sortedDays = [...schedule.dts].sort((a, b) => a - b);
  const eventDay = eventDate.getDate();

  // Later the same month? Two entries can resolve to the same day in a short
  // month (the 31st and "Last" in a 31-day month), and a strict comparison
  // skips the duplicate rather than producing a zero-length period.
  for (const entry of sortedDays) {
    if (resolveMonthDay(entry, eventDate) > eventDay) {
      return DateUtils.setDayOfMonth(eventDate, entry);
    }
  }

  // Otherwise the first selected date of the next active month. Set the day to
  // 1 before stepping the month, or JavaScript rolls e.g. Jan 31 into March.
  const nextMonth = new Date(eventDate);
  nextMonth.setDate(1);
  nextMonth.setMonth(nextMonth.getMonth() + evy);
  return DateUtils.setDayOfMonth(
    DateUtils.toDateAtNoon(nextMonth),
    sortedDays[0],
  );
}

/**
 * The occurrence a weekly schedule produces after `eventDate`.
 *
 * `generateWeeklyEvents` emits every selected weekday within an active week,
 * then steps `evy` weeks, so the next occurrence is the next selected weekday
 * later in the same week when there is one, and otherwise the first selected
 * weekday of the next active week. Weekdays are 1-based (1 = Sunday).
 */
function nextWeeklyOccurrence(
  schedule: Schedule,
  eventDate: Date,
): Date | null {
  if (!schedule.dys?.length) {
    // A weekly schedule with no weekdays produces no events; keep the old
    // whole-interval span so a legacy row still yields a usable period.
    const evy = schedule.evy || 1;
    return DateUtils.addTime(eventDate, evy * DAYS_IN_WEEK, TimeUnit.Day);
  }

  const evy = schedule.evy || 1;
  const sortedDays = [...schedule.dys].sort((a, b) => a - b);
  const eventWeekday = eventDate.getDay() + 1; // JS 0-6 -> schema 1-7

  for (const day of sortedDays) {
    if (day > eventWeekday) {
      return DateUtils.addTime(eventDate, day - eventWeekday, TimeUnit.Day);
    }
  }

  // Wrap to the first selected weekday of the week `evy` weeks on.
  const daysAhead = DAYS_IN_WEEK * evy - eventWeekday + sortedDays[0];
  return DateUtils.addTime(eventDate, daysAhead, TimeUnit.Day);
}
