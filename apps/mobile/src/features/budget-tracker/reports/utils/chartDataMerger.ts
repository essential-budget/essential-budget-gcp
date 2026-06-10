import {
  ItemEvent,
  GridItemEvent,
  HistoryItem,
  ItemEventStatus,
  Category,
  Item,
  Account,
  Schedule,
  formatItemEventStatus,
  DAYS_IN_WEEK,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';

/**
 * Filters grid item events to only include scheduled (non-resolved) item events.
 * Used by charts that show projected balances where resolved events should be excluded.
 *
 * @param events - Array of grid item events (may include headers)
 * @returns Array of ItemEvents excluding headers and resolved events
 */
export function filterScheduledEvents(events: GridItemEvent[]): ItemEvent[] {
  return events.filter(
    (e): e is ItemEvent => !e.header && e.sts !== ItemEventStatus.Resolved,
  );
}

/**
 * Merges resolved items from history into calculated item events for charts.
 * This allows charts to display actual amounts for resolved transactions
 * while maintaining pay period boundaries based on the original due dates.
 *
 * @param itemEvents - Calculated item events from ItemEventCalculator
 * @param historyItems - Resolved items from history within the date range (used for adding history-only events)
 * @param accounts - Current accounts in the budget (optional, for validation)
 * @param categories - Current categories in the budget (optional, for validation)
 * @param allHistoryLookup - Optional map of ALL history items by key (itemId_pos) for payOn lookup.
 *                           Used to correct payOn on resolved events whose history is in a different period.
 *                           When a resolved event's change record is archived, its payOn reverts to dueOn.
 *                           This lookup allows finding the correct payOn from history regardless of period.
 * @returns Item events with resolved amounts replaced from history
 */
export function mergeResolvedItemsIntoEvents(
  itemEvents: ItemEvent[],
  historyItems: HistoryItem[],
  accounts?: any[],
  categories?: Category[],
  allHistoryLookup?: Map<string, HistoryItem>,
): ItemEvent[] {
  // If no history items AND no allHistoryLookup, return original events
  // We need to process even with empty historyItems if allHistoryLookup is provided
  // for cross-period payOn correction on resolved/deleted events.
  if ((!historyItems || historyItems.length === 0) && !allHistoryLookup) {
    return itemEvents;
  }

  // Create lookup maps for validation if provided
  const accountMap = new Map<string, any>();
  if (accounts) {
    accounts.forEach((acc) => accountMap.set(acc.id, acc));
  }

  // Category lookup by name+type (for matching when category might have been recreated with new ID)
  const categoryByNameMap = new Map<string, Category>();
  // Category lookup by ID (primary lookup - most reliable)
  const categoryByIdMap = new Map<string, Category>();
  if (categories) {
    categories.forEach((cat) => {
      if (cat.id) categoryByIdMap.set(cat.id, cat);
      categoryByNameMap.set(`${cat.nm}_${cat.typ}`, cat);
    });
  }

  // Create a map of history items by itemId, scheduleId, and position for quick lookup
  // Using schId in the key is critical for items with multiple one-time schedules,
  // which all have pos=1 but different schedule IDs.
  const historyMap = new Map<string, HistoryItem>();
  historyItems.forEach((historyItem) => {
    // Key includes scheduleId to distinguish between different schedules with same position
    // For old history entries without schId, fall back to itemId_pos
    // Use history id as fallback when item was deleted (itmId set to NULL)
    const itemKey = historyItem.itmId || `orphan_${historyItem.id}`;
    const key = historyItem.schId
      ? `${itemKey}_${historyItem.schId}_${historyItem.pos}`
      : `${itemKey}_${historyItem.pos}`;
    historyMap.set(key, historyItem);
  });

  // First pass: Update existing events that have matching history
  // Note: ItemEventCalculator INCLUDES resolved events (with sts='R'), and their
  // payOn may be wrong if the change record was archived (losing the payOn override).
  // We use the history's payOn to correct the event's date, ensuring it appears
  // in the correct period.
  const updatedEvents = itemEvents.map((event) => {
    // Look for matching history item using schId to distinguish between
    // different schedules with the same position (e.g., multiple one-time schedules)
    const keyWithSchId = `${event.item.id}_${event.schId}_${event.pos}`;
    const keyWithoutSchId = `${event.item.id}_${event.pos}`;
    // Try with schId first, fall back to without for old history entries
    const historyItem =
      historyMap.get(keyWithSchId) || historyMap.get(keyWithoutSchId);

    if (historyItem) {
      // Mark as processed so we don't add it again later
      // Delete using the key that was actually found (with or without schId)
      historyMap.delete(keyWithSchId);
      historyMap.delete(keyWithoutSchId);

      // Create a new event with amount fields derived from history.
      //   amt    = budget reference (history.bgtAmt, falling back to
      //            history.amt for older records that didn't store budget).
      //   effAmt = history.amt — period-aggregation amount for resolved
      //            events. The resolve flow already stored the right
      //            value here: sum of transactions for tracking-with-txs,
      //            or the budget/paid amount when no txs were involved.
      //   actAmt = history.amt — same value as effAmt for resolved events
      //            (the actuals also matched the real balance impact).
      //            Kept as a separate field because for *unresolved*
      //            events effAmt and actAmt differ.
      //   remAmt = 0 — resolved events have nothing left to project.
      //   txTotal stays as the calculator's value (history layer doesn't
      //   carry tx detail; consumers wanting the resolved actual use
      //   actAmt).
      const updatedEvent: ItemEvent = {
        ...event,
        // Update status from history (Resolved 'R' or Deleted 'D')
        sts: historyItem.sts as ItemEventStatus,
        stsFormatted: formatItemEventStatus(historyItem.sts as ItemEventStatus),
        amt: historyItem.bgtAmt ?? historyItem.amt,
        effAmt: historyItem.amt,
        remAmt: 0,
        actAmt: historyItem.amt,
        txTotal: event.txTotal,
        // Keep the original due date for pay period grouping
        // but update payOn if it was changed (payOn is the effective/displayed date)
        // Normalize to local noon for consistent comparison with period boundaries
        payOn: historyItem.payOn
          ? DateUtils.toDateAtNoon(historyItem.payOn)
          : event.payOn,
        // Add paid date if available
        pdOn: historyItem.pd,
        // Update display name if it was changed
        nm: historyItem.nm || event.nm,
        displayName: historyItem.nm || event.displayName,
        // Update description if it was changed
        des: historyItem.des !== undefined ? historyItem.des : event.des,
        // Mark as history-derived so charts can style resolved events differently
        fromHistory: true,
        // Store the database UUID for HistoryViewModal
        historyId: historyItem.id,
      };

      // Update account if it was changed
      // Check if the account from history still exists
      if (historyItem.actId) {
        const accountExists = accountMap.has(historyItem.actId);

        if (accountExists) {
          // Account still exists, use the current account data
          const currentAccount = accountMap.get(historyItem.actId);
          updatedEvent.item = {
            ...event.item,
            act: historyItem.actId,
            account: currentAccount,
          };
        } else {
          // Account no longer exists, create a placeholder from history data
          updatedEvent.item = {
            ...event.item,
            act: historyItem.actId,
            account: {
              id: historyItem.actId,
              nm: historyItem.actNm || 'Deleted Account',
              bgt: event.item.account?.bgt || '',
              des: '',
              bal: 0,
              sort: 999,
            },
          };
        }
      }

      // Update category if it was changed
      // Try to find category: 1) by ID, 2) by name+type, 3) create placeholder
      if (historyItem.catId) {
        // First try by ID (most reliable)
        let currentCategory = categoryByIdMap.get(historyItem.catId);

        // Fall back to name+type lookup (handles category recreation with new ID)
        if (!currentCategory && historyItem.catNm && historyItem.catTyp) {
          const categoryKey = `${historyItem.catNm}_${historyItem.catTyp}`;
          currentCategory = categoryByNameMap.get(categoryKey);
        }

        if (currentCategory) {
          // Category found, use it
          updatedEvent.item = {
            ...(updatedEvent.item || event.item),
            cat: currentCategory.id,
            category: currentCategory,
          };
        } else {
          // Category no longer exists, create placeholder from history data
          updatedEvent.item = {
            ...(updatedEvent.item || event.item),
            cat: historyItem.catId,
            category: {
              id: historyItem.catId,
              nm: historyItem.catNm || 'Unknown Category',
              typ:
                (historyItem.catTyp as 'I' | 'E' | 'T') ||
                event.item.category?.typ ||
                'E',
              bgt: event.item.category?.bgt || '',
              // Icon from history (color computed dynamically from theme palette)
              icn: historyItem.icn,
              sort: 999,
            },
          };
        }
      }

      return updatedEvent;
    }

    // No matching history in the current period's filtered list.
    // For resolved/deleted events, check allHistoryLookup to find their history in a different period.
    // This handles the case where a resolved event's change record was archived, causing payOn to
    // revert to dueOn. The history's payOn has the correct date.
    if (
      allHistoryLookup &&
      (event.sts === ItemEventStatus.Resolved ||
        event.sts === ItemEventStatus.Deleted)
    ) {
      // Try with schId first, fall back to without for old history entries
      const historyFromAllPeriods =
        allHistoryLookup.get(keyWithSchId) ||
        allHistoryLookup.get(keyWithoutSchId);
      if (historyFromAllPeriods?.payOn) {
        // Found history in a different period - update payOn to correct the event's date.
        // The event will then be filtered to the correct period by getEventsForPeriod.
        return {
          ...event,
          payOn: DateUtils.toDateAtNoon(historyFromAllPeriods.payOn),
          // Also update fromHistory and historyId so the event is recognized as resolved
          fromHistory: true,
          historyId: historyFromAllPeriods.id,
        };
      }
    }

    return event;
  });

  // Second pass: Add new events for history items that didn't match any calculated events
  // These are resolved/deleted items where ALL positions were resolved/deleted,
  // so ItemEventCalculator skipped them entirely.
  // Note: The API query returns both resolved ('R') and deleted ('D') items.
  const addedEvents: ItemEvent[] = [];
  historyMap.forEach((historyItem) => {
    // Determine category: 1) by ID, 2) by name+type, 3) create placeholder
    let category: Category | undefined;

    // First try by ID (most reliable)
    if (historyItem.catId) {
      category = categoryByIdMap.get(historyItem.catId);
    }

    // Fall back to name+type lookup (handles category recreation with new ID)
    if (!category && historyItem.catNm && historyItem.catTyp) {
      const categoryKey = `${historyItem.catNm}_${historyItem.catTyp}`;
      category = categoryByNameMap.get(categoryKey);
    }

    // If category not found, create placeholder from history data
    if (!category) {
      category = {
        id: historyItem.catId,
        nm: historyItem.catNm || 'Unknown Category',
        typ: (historyItem.catTyp as 'I' | 'E' | 'T') || 'E',
        bgt: '',
        icn: historyItem.icn || '',
        sort: 999,
        upd: new Date().toISOString(),
      };
    }

    // Create a new ItemEvent from a history record that had no matching
    // calculated event (fully-resolved schedules drop out of
    // calculateItemEvents). Field semantics same as the matched-event
    // path above: effAmt = actAmt = history.amt for resolved events.
    const newEvent: ItemEvent = {
      header: false,
      id: historyItem.id,
      index: 0, // Will be set by sorting/display logic
      // Schedule ID - may be empty for old history records that were created before schId was tracked.
      schId: historyItem.schId || '',
      pos: historyItem.pos,
      nm: historyItem.nm,
      displayName: historyItem.nm,
      sort: 0, // Will be set by sorting/display logic
      amt: historyItem.bgtAmt ?? historyItem.amt,
      effAmt: historyItem.amt,
      remAmt: 0,
      actAmt: historyItem.amt,
      txTotal: 0,
      // Use actual status from history (Resolved 'R' or Deleted 'D')
      sts: historyItem.sts as ItemEventStatus,
      stsFormatted: formatItemEventStatus(historyItem.sts as ItemEventStatus),
      // Normalize dates to local noon for consistent comparison with period boundaries
      // (history items come from backend as UTC noon)
      dueOn: DateUtils.toDateAtNoon(historyItem.due), // Use the original scheduled due date
      // payOn is the effective/displayed date (user-adjusted, or same as due if not moved)
      payOn: DateUtils.toDateAtNoon(historyItem.payOn || historyItem.due),
      adj: 0, // Difference between dueOn and payOn in days
      pdOn: historyItem.pd,
      des: historyItem.des,
      totals: [], // No running totals for added history events
      schedule: {} as any, // No schedule for resolved history events
      item: {} as Item, // Will be populated below
      // Mark as history-derived so UI opens HistoryViewModal instead of ItemEventEditModal
      fromHistory: true,
      // Store the database UUID for HistoryViewModal
      historyId: historyItem.id,
    };

    // Determine account for the item
    let account: Account;
    if (historyItem.actId && accountMap.has(historyItem.actId)) {
      // Account still exists, use current account data
      account = accountMap.get(historyItem.actId)!;
    } else {
      // Account doesn't exist or wasn't specified, create placeholder
      account = {
        id: historyItem.actId ?? '',
        nm:
          historyItem.actNm ||
          (historyItem.actId ? 'Deleted Account' : 'Unknown Account'),
        bal: 0,
        bgt: '',
        des: '',
        sort: 999,
        typ: 'checking',
        upd: new Date().toISOString(),
      };
    }

    // Now populate the item with all required fields
    // Mark position as resolved or deleted based on history status
    const isDeleted = historyItem.sts === ItemEventStatus.Deleted;
    newEvent.item = {
      id: historyItem.itmId || historyItem.id, // Use history id when item was deleted
      nm: historyItem.nm,
      act: historyItem.actId ?? '',
      cat: category.id,
      category: category,
      des: historyItem.des,
      bgt: '', // Budget ID not stored in history
      res: isDeleted ? [] : [historyItem.pos], // Mark as resolved
      del: isDeleted ? [historyItem.pos] : [], // Mark as deleted
      auto: false,
      sch: [],
      sort: 0,
      account: account,
    };

    addedEvents.push(newEvent);
  });

  // Combine updated events with newly added events
  const allEvents = [...updatedEvents, ...addedEvents];

  // Sort by pay date with stable secondary key to ensure deterministic order
  allEvents.sort((a, b) => {
    const dateCompare = a.payOn.getTime() - b.payOn.getTime();
    if (dateCompare !== 0) return dateCompare;
    // Secondary sort by itemId_pos for stability (event.id can change between sources)
    const aKey = `${a.item.id}_${a.pos}`;
    const bKey = `${b.item.id}_${b.pos}`;
    return aKey.localeCompare(bKey);
  });

  return allEvents;
}

/**
 * Checks if history should be queried for the given date range.
 * History is only needed if the period includes past or current dates.
 *
 * @param startDate - Start of the period
 * @returns True if history should be queried
 */
export function shouldQueryHistory(_startDate: Date): boolean {
  // Always query history - users can resolve events for any date range,
  // including future events that they've paid early. The query already
  // filters by date range, so there's no performance concern.
  return true;
}

/**
 * Creates a combined list of income events for pay period calculation.
 *
 * This combines:
 * 1. Scheduled income events from itemEvents (future events not yet resolved/deleted)
 * 2. RESOLVED historical income events (status 'R') - these represent actual paychecks received
 *
 * IMPORTANT: Scheduled income events are EXCLUDED if there's a corresponding DELETED history entry.
 * This ensures that deleted income events don't anchor pay periods even if the schedule
 * still generates them (due to timing/sync issues).
 *
 * Deleted historical events (status 'D') are NOT included because:
 * - A deleted event means "this won't happen" and shouldn't anchor a pay period
 * - If all income for a period is deleted, the period boundaries should naturally shift
 *
 * @param itemEvents - Calculated item events from ItemEventCalculator
 * @param historyItems - History items (resolved/deleted) from the cache
 * @param categories - Categories for determining income type
 * @returns Combined GridItemEvent array for pay period calculation
 */
export function combineEventsForPayPeriodCalculation(
  itemEvents: GridItemEvent[],
  historyItems: HistoryItem[],
  categories: Category[],
): GridItemEvent[] {
  // Build a set of DELETED income event keys - these should NOT anchor pay periods
  const deletedIncomeKeys = new Set<string>();
  historyItems
    .filter((h) => h.sts === 'D' && h.catTyp === 'I')
    .forEach((h) => {
      deletedIncomeKeys.add(`${h.itmId || `orphan_${h.id}`}_${h.pos}`);
    });

  // Start with scheduled events, but EXCLUDE those that have been deleted
  const combinedEvents: GridItemEvent[] = [];
  const existingKeys = new Set<string>();

  itemEvents
    .filter((e): e is ItemEvent => !('header' in e) || !e.header)
    .forEach((e) => {
      const key = `${e.item?.id}_${e.pos}`;
      const category =
        e.item?.category || categories.find((c) => c.id === e.item?.cat);

      // Skip deleted income events - they shouldn't anchor pay periods
      if (category?.typ === 'I') {
        // Check schedule.del (source of truth for scheduled events)
        // Note: schedule.del uses raw positions, e.pos is display position
        const startPos = e.schedule?.startPos || 1;
        const rawPos = e.pos - startPos + 1;
        if (e.schedule?.del?.includes(rawPos)) return;

        // Check event status (for history-merged events)
        if (e.sts === ItemEventStatus.Deleted) return;

        // Check history records (backup for timing issues when schedule cache not yet updated)
        if (deletedIncomeKeys.has(key)) return;
      }

      existingKeys.add(key);
      combinedEvents.push(e);
    });

  // Also add header events back
  itemEvents
    .filter((e) => 'header' in e && e.header)
    .forEach((e) => combinedEvents.push(e));

  // Add resolved historical income events that aren't already in itemEvents
  historyItems
    .filter((h) => {
      // Only include RESOLVED events (not deleted)
      if (h.sts !== 'R') return false;
      // Only include income events
      if (h.catTyp !== 'I') return false;
      // Skip if already in itemEvents
      const key = `${h.itmId || `orphan_${h.id}`}_${h.pos}`;
      if (existingKeys.has(key)) return false;
      return true;
    })
    .forEach((h) => {
      // Create a minimal ItemEvent structure for pay period calculation
      // Only needs: payOn date, item.category.typ = 'I'
      const category = categories.find((c) => c.id === h.catId) || {
        id: h.catId,
        nm: h.catNm || 'Income',
        typ: 'I' as const,
        bgt: '',
        sort: 0,
      };

      // Synthetic event used only for pay-period boundary calculation; same
      // amount-field contract as the merged events above (effAmt = actAmt
      // = history.amt for resolved).
      const syntheticEvent: ItemEvent = {
        header: false,
        id: h.id,
        index: 0,
        schId: h.schId || '',
        pos: h.pos,
        nm: h.nm,
        displayName: h.nm,
        sort: 0,
        amt: h.bgtAmt ?? h.amt,
        effAmt: h.amt,
        remAmt: 0,
        actAmt: h.amt,
        txTotal: 0,
        sts: ItemEventStatus.Resolved,
        stsFormatted: 'Resolved',
        dueOn: DateUtils.toDateAtNoon(h.due),
        payOn: DateUtils.toDateAtNoon(h.payOn || h.due),
        adj: 0,
        des: h.des,
        totals: [],
        schedule: {} as any,
        item: {
          id: h.itmId || h.id, // Use history id when item was deleted
          nm: h.nm,
          act: h.actId || '',
          cat: h.catId,
          category,
          bgt: '',
          sch: [],
          sort: 0,
          // Required fields for Item type - using placeholder values
          // since this is only used for pay period boundary calculation
          account: undefined as unknown as Account,
          auto: false,
          upd: new Date().toISOString(),
        } as Item,
        fromHistory: true,
        historyId: h.id,
      };

      combinedEvents.push(syntheticEvent);
      existingKeys.add(`${h.itmId || `orphan_${h.id}`}_${h.pos}`);
    });

  return combinedEvents;
}

/**
 * Creates a date range that accounts for the entire day.
 * Start date is at beginning of day (00:00:00)
 * End date is at beginning of next day (00:00:00 of the following day)
 *
 * @param startDate - Start date
 * @param endDate - End date
 * @returns Normalized date range
 */
export function normalizeDateRange(
  startDate: Date,
  endDate: Date,
): { start: Date; end: Date } {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const end = new Date(endDate);
  // If end date is already at midnight, keep it
  // Otherwise, move to start of next day
  if (
    end.getHours() !== 0 ||
    end.getMinutes() !== 0 ||
    end.getSeconds() !== 0
  ) {
    end.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() + 1);
  }

  return { start, end };
}

/**
 * Extracts income dates from itemEvents for pay period boundaries.
 *
 * This is the source of truth for pay period boundaries because it uses
 * the events already correctly calculated by ItemEventCalculator.
 *
 * IMPORTANT: Do NOT recalculate dates from Item schedules - that duplicates
 * ItemEventCalculator logic and can produce different results.
 *
 * @param itemEvents - Item events already calculated by ItemEventCalculator
 * @param categories - Categories for determining income type
 * @returns Sorted array of unique income dates
 */
export function extractIncomeDatesFromEvents(
  itemEvents: ItemEvent[],
  categories: Category[],
): Date[] {
  const incomeDatesMap = new Map<string, Date>();

  // Filter to income events and extract unique dates
  itemEvents.forEach((event) => {
    // Check if this is an income event
    const category =
      event.item?.category || categories.find((c) => c.id === event.item?.cat);
    if (category?.typ !== 'I') return;

    // Use payOn date (the effective date for display/calculation)
    const dateKey = event.payOn.toISOString().split('T')[0];
    if (!incomeDatesMap.has(dateKey)) {
      incomeDatesMap.set(dateKey, DateUtils.toDateAtNoon(event.payOn));
    }
  });

  // Return sorted dates
  return Array.from(incomeDatesMap.values()).sort(
    (a, b) => a.getTime() - b.getTime(),
  );
}

/**
 * @deprecated Use extractIncomeDatesFromEvents instead.
 * This function duplicates ItemEventCalculator logic and can produce different results.
 *
 * Calculates income dates for pay period boundaries directly from Items.
 *
 * This is the source of truth for pay period boundaries because:
 * 1. It uses the Item's schedules to calculate when income events occur
 * 2. It only excludes positions in the `del` array (truly deleted)
 * 3. Resolved positions (in `res` array) STILL anchor pay periods
 *
 * This bypasses all race conditions that occur when trying to merge:
 * - itemEvents (which excludes resolved positions)
 * - history cache (which updates asynchronously)
 * - optimistic state (which is cleared at unpredictable times)
 *
 * @param items - All items in the budget
 * @param categories - Categories for determining income type
 * @param forecastYears - How many years to calculate (default: 3)
 * @returns Sorted array of unique income dates
 */
export function getPayPeriodIncomeDates(
  items: Item[],
  categories: Category[],
  forecastYears: number = 3,
): Date[] {
  const incomeDatesMap = new Map<string, Date>();
  const today = DateUtils.toDateAtNoon(new Date());
  const endOfForecast = DateUtils.addTime(
    today,
    forecastYears * 12,
    TimeUnit.Month,
  );

  // Process each item
  items.forEach((item) => {
    // Check if this is an income item
    const category = item.category || categories.find((c) => c.id === item.cat);
    if (category?.typ !== 'I') return;

    // Process each schedule for this income item
    item.sch.forEach((schedule) => {
      const eventDates = generateScheduleEventDates(schedule, endOfForecast);

      // Add dates that aren't deleted
      eventDates.forEach(({ date, rawPos }) => {
        // Only exclude if this position is DELETED
        // Resolved positions (in schedule.res) should STILL anchor pay periods
        if (schedule.del?.includes(rawPos)) return;

        const dateKey = date.toISOString().split('T')[0];
        if (!incomeDatesMap.has(dateKey)) {
          incomeDatesMap.set(dateKey, date);
        }
      });
    });
  });

  // Return sorted dates
  return Array.from(incomeDatesMap.values()).sort(
    (a, b) => a.getTime() - b.getTime(),
  );
}

/**
 * Generates event dates from a schedule (mirrors ItemEventCalculator logic).
 * Returns dates with their raw position numbers for deletion checking.
 */
function generateScheduleEventDates(
  schedule: Schedule,
  endOfForecast: Date,
): Array<{ date: Date; rawPos: number }> {
  const events: Array<{ date: Date; rawPos: number }> = [];
  let rawPos = 0;

  if (!schedule.rep) {
    // One-time occurrence
    if (schedule.on) {
      const dueOn = DateUtils.toDateAtNoon(schedule.on);
      if (dueOn <= endOfForecast) {
        rawPos++;
        events.push({ date: dueOn, rawPos });
      }
    }
    return events;
  }

  // Repeating schedule
  const increment = schedule.evy || 1;
  const begDate = schedule.beg
    ? DateUtils.toDateAtNoon(schedule.beg)
    : DateUtils.toDateAtNoon(new Date());
  const endDate = schedule.end
    ? DateUtils.toDateAtNoon(schedule.end)
    : endOfForecast;

  if (!endDate) return events;

  if (schedule.weekly && schedule.dys?.length) {
    // Weekly schedule
    const weekDays = [...schedule.dys].sort((a, b) => a - b);
    const currentDay = begDate.getDay();

    // Find first weekday that's >= current day (converted to 1-based)
    let firstDay = weekDays.find((d) => d - 1 >= currentDay);
    const startDate = new Date(begDate);

    if (!firstDay) {
      firstDay = weekDays[0];
      startDate.setDate(
        startDate.getDate() + (DAYS_IN_WEEK - currentDay) + (firstDay - 1),
      );
    } else {
      startDate.setDate(startDate.getDate() + (firstDay - 1 - currentDay));
    }

    const currentDate = new Date(DateUtils.toDateAtNoon(startDate));
    let isFirstWeek = true;

    while (currentDate <= endDate) {
      weekDays.forEach((day) => {
        if (isFirstWeek && day - 1 < startDate.getDay()) {
          return;
        }

        const dueOn = new Date(currentDate);
        dueOn.setDate(dueOn.getDate() - dueOn.getDay() + (day - 1));
        const normalizedDueOn = DateUtils.toDateAtNoon(dueOn);

        if (normalizedDueOn <= endOfForecast && normalizedDueOn >= begDate) {
          rawPos++;
          events.push({ date: normalizedDueOn, rawPos });
        }
      });

      isFirstWeek = false;
      currentDate.setDate(currentDate.getDate() + DAYS_IN_WEEK * increment);
    }
  } else if (!schedule.weekly && schedule.dts?.length) {
    // Monthly schedule
    const dayNums = schedule.dts.sort((a, b) => a - b);
    const startMonth = new Date(begDate);
    startMonth.setDate(1);

    const currentMonth = new Date(startMonth);
    let isFirstMonth = true;

    while (currentMonth <= endDate) {
      dayNums.forEach((dayNum) => {
        const year = currentMonth.getFullYear();
        const month = currentMonth.getMonth();
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const effectiveDay = Math.min(dayNum, daysInMonth);

        const dueOn = DateUtils.toDateAtNoon(
          new Date(year, month, effectiveDay),
        );

        if (isFirstMonth && dueOn < begDate) {
          return;
        }

        if (dueOn <= endOfForecast && dueOn <= endDate) {
          rawPos++;
          events.push({ date: dueOn, rawPos });
        }
      });

      isFirstMonth = false;
      currentMonth.setMonth(currentMonth.getMonth() + increment);
    }
  }

  return events;
}
