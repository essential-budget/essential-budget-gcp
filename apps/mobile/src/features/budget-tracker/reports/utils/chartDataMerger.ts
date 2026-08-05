import {
  FlowEvent,
  GridFlowEvent,
  HistoryItem,
  FlowEventStatus,
  Category,
  Flow,
  Account,
  formatFlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Filters grid flow events to only include scheduled (non-resolved) flow events.
 * Used by charts that show projected balances where resolved events should be excluded.
 *
 * @param events - Array of grid flow events (may include headers)
 * @returns Array of ItemEvents excluding headers and resolved events
 */
export function filterScheduledEvents(events: GridFlowEvent[]): FlowEvent[] {
  return events.filter(
    (e): e is FlowEvent => !e.header && e.sts !== FlowEventStatus.Resolved,
  );
}

/**
 * Merges resolved items from history into calculated flow events for charts.
 * This allows charts to display actual amounts for resolved transactions
 * while maintaining pay period boundaries based on the original due dates.
 *
 * @param itemEvents - Calculated flow events from FlowEventCalculator
 * @param historyItems - Resolved items from history within the date range (used for adding history-only events)
 * @param accounts - Current accounts in the budget (optional, for validation)
 * @param categories - Current categories in the budget (optional, for validation)
 * @param allHistoryLookup - Optional map of ALL history items by key (itemId_pos) for payOn lookup.
 *                           Used to correct payOn on resolved events whose history is in a different period.
 *                           When a resolved event's change record is archived, its payOn reverts to dueOn.
 *                           This lookup allows finding the correct payOn from history regardless of period.
 * @returns Flow events with resolved amounts replaced from history
 */
export function mergeResolvedItemsIntoEvents(
  itemEvents: FlowEvent[],
  historyItems: HistoryItem[],
  accounts?: any[],
  categories?: Category[],
  allHistoryLookup?: Map<string, HistoryItem>,
): FlowEvent[] {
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

  // Create a map of history entries by flowId, scheduleId, and position for quick lookup
  // Using schId in the key is critical for flows with multiple one-time schedules,
  // which all have pos=1 but different schedule IDs.
  const historyMap = new Map<string, HistoryItem>();
  historyItems.forEach((historyItem) => {
    // Key includes scheduleId to distinguish between different schedules with same position
    // For old history entries without schId, fall back to itemId_pos
    // Use history id as fallback when item was deleted (flowId set to NULL)
    const itemKey = historyItem.flowId || `orphan_${historyItem.id}`;
    const key = historyItem.schId
      ? `${itemKey}_${historyItem.schId}_${historyItem.pos}`
      : `${itemKey}_${historyItem.pos}`;
    historyMap.set(key, historyItem);
  });

  // First pass: Update existing events that have matching history
  // Note: FlowEventCalculator INCLUDES resolved events (with sts='R'), and their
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
      const updatedEvent: FlowEvent = {
        ...event,
        // Update status from history (Resolved 'R' or Deleted 'D')
        sts: historyItem.sts as FlowEventStatus,
        stsFormatted: formatFlowEventStatus(historyItem.sts as FlowEventStatus),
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
      (event.sts === FlowEventStatus.Resolved ||
        event.sts === FlowEventStatus.Deleted)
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
  // so FlowEventCalculator skipped them entirely.
  // Note: The API query returns both resolved ('R') and deleted ('D') items.
  const addedEvents: FlowEvent[] = [];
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

    // Create a new FlowEvent from a history record that had no matching
    // calculated event (fully-resolved schedules drop out of
    // calculateFlowEvents). Field semantics same as the matched-event
    // path above: effAmt = actAmt = history.amt for resolved events.
    const newEvent: FlowEvent = {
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
      sts: historyItem.sts as FlowEventStatus,
      stsFormatted: formatFlowEventStatus(historyItem.sts as FlowEventStatus),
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
      item: {} as Flow, // Will be populated below
      // Mark as history-derived so UI opens HistoryViewModal instead of FlowEventEditModal
      fromHistory: true,
      // Store the database UUID for HistoryViewModal
      historyId: historyItem.id,
    };

    // Determine account for the flow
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

    // Now populate the flow with all required fields
    // Mark position as resolved or deleted based on history status
    const isDeleted = historyItem.sts === FlowEventStatus.Deleted;
    newEvent.item = {
      id: historyItem.flowId || historyItem.id, // Use history id when item was deleted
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
 * the events already correctly calculated by FlowEventCalculator.
 *
 * IMPORTANT: Do NOT recalculate dates from Flow schedules - that duplicates
 * FlowEventCalculator logic and can produce different results.
 *
 * @param itemEvents - Flow events already calculated by FlowEventCalculator
 * @param categories - Categories for determining income type
 * @returns Sorted array of unique income dates
 */
export function extractIncomeDatesFromEvents(
  itemEvents: FlowEvent[],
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
