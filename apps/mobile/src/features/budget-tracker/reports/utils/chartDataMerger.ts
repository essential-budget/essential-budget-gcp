import {
  ItemEvent,
  GridItemEvent,
  HistoryItem,
  ItemEventStatus,
  Category,
  Item,
  Account,
  formatItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Merges resolved items from history into calculated item events for charts.
 * This allows charts to display actual amounts for resolved transactions
 * while maintaining pay period boundaries based on the original due dates.
 *
 * @param itemEvents - Calculated item events from ItemEventCalculator
 * @param historyItems - Resolved items from history within the date range
 * @param accounts - Current accounts in the budget (optional, for validation)
 * @param categories - Current categories in the budget (optional, for validation)
 * @returns Item events with resolved amounts replaced from history
 */
export function mergeResolvedItemsIntoEvents(
  itemEvents: ItemEvent[],
  historyItems: HistoryItem[],
  accounts?: any[],
  categories?: Category[],
): ItemEvent[] {
  // If no history items, return original events
  if (!historyItems || historyItems.length === 0) {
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

  // Create a map of history items by itemId and position for quick lookup
  const historyMap = new Map<string, HistoryItem>();
  historyItems.forEach((historyItem) => {
    // Key is combination of itemId and position
    const key = `${historyItem.itmId}_${historyItem.pos}`;
    historyMap.set(key, historyItem);
  });

  // First pass: Update existing events that have matching history
  // Note: ItemEventGenerator does NOT generate events for resolved/deleted positions,
  // so itemEvents only contains SCHEDULED events. History items for resolved/deleted
  // positions will be handled in the second pass (adding new events).
  const updatedEvents = itemEvents.map((event) => {
    // Look for matching history item
    const key = `${event.item.id}_${event.pos}`;
    const historyItem = historyMap.get(key);

    if (historyItem) {
      // Mark as processed so we don't add it again later
      historyMap.delete(key);

      // Create a new event with actual amount from history
      const updatedEvent: ItemEvent = {
        ...event,
        // Update status from history (Resolved 'R' or Deleted 'D')
        sts: historyItem.sts as ItemEventStatus,
        stsFormatted: formatItemEventStatus(historyItem.sts as ItemEventStatus),
        // Use actual amount from history
        amt: historyItem.amt,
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

    // Create a new ItemEvent from the history item
    // These events are purely from history (no matching calculated event exists)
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
      amt: historyItem.amt,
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
      id: historyItem.itmId,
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
      deletedIncomeKeys.add(`${h.itmId}_${h.pos}`);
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
      const key = `${h.itmId}_${h.pos}`;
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

      const syntheticEvent: ItemEvent = {
        header: false,
        id: h.id,
        index: 0,
        schId: h.schId || '',
        pos: h.pos,
        nm: h.nm,
        displayName: h.nm,
        sort: 0,
        amt: h.amt,
        sts: ItemEventStatus.Resolved,
        stsFormatted: 'Resolved',
        dueOn: DateUtils.toDateAtNoon(h.due),
        payOn: DateUtils.toDateAtNoon(h.payOn || h.due),
        adj: 0,
        des: h.des,
        totals: [],
        schedule: {} as any,
        item: {
          id: h.itmId,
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
      existingKeys.add(`${h.itmId}_${h.pos}`);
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
