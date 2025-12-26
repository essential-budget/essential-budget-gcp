import {
  ItemEvent,
  HistoryItem,
  ItemEventStatus,
  Category,
  Item,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';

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

  const categoryMap = new Map<string, Category>();
  if (categories) {
    categories.forEach((cat) => categoryMap.set(`${cat.nm}_${cat.typ}`, cat));
  }

  // Create a map of history items by itemId and position for quick lookup
  const historyMap = new Map<string, HistoryItem>();
  historyItems.forEach((historyItem) => {
    // Key is combination of itemId and position
    const key = `${historyItem.itmId}_${historyItem.pos}`;
    historyMap.set(key, historyItem);
  });

  // First pass: Update existing events that have matching history
  const updatedEvents = itemEvents.map((event) => {
    // Skip if event is already marked as resolved or deleted
    if (
      event.sts === ItemEventStatus.Resolved ||
      event.sts === ItemEventStatus.Deleted
    ) {
      return event;
    }

    // Look for matching history item
    const key = `${event.item.id}_${event.pos}`;
    const historyItem = historyMap.get(key);

    if (historyItem) {
      // Mark as processed so we don't add it again later
      historyMap.delete(key);

      // Create a new event with actual amount from history
      const updatedEvent: ItemEvent = {
        ...event,
        // Update status to resolved
        sts: ItemEventStatus.Resolved,
        stsFormatted: 'Resolved',
        // Use actual amount from history
        amt: historyItem.amt,
        // Keep the original due date for pay period grouping
        // but update payOn if it was changed
        payOn: historyItem.pd ? historyItem.pd : event.payOn,
        // Add paid date if available
        pdOn: historyItem.pd,
        // Update display name if it was changed
        nm: historyItem.nm || event.nm,
        displayName: historyItem.nm || event.displayName,
        // Update description if it was changed
        des: historyItem.des !== undefined ? historyItem.des : event.des,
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
      // Check if the category from history still exists (by name and type)
      if (historyItem.catId && historyItem.catNm) {
        const categoryKey = `${historyItem.catNm}_${historyItem.catTyp}`;
        const categoryExists = categoryMap.has(categoryKey);

        if (categoryExists) {
          // Category still exists (same name and type), use the current category
          const currentCategory = categoryMap.get(categoryKey);
          if (currentCategory) {
            updatedEvent.item = {
              ...(updatedEvent.item || event.item),
              cat: currentCategory.id, // Use current ID (might be different)
              category: currentCategory,
            };
          }
        } else {
          // Category no longer exists or has changed, create from history data
          updatedEvent.item = {
            ...(updatedEvent.item || event.item),
            cat: historyItem.catId,
            category: {
              id: historyItem.catId,
              nm: historyItem.catNm,
              typ:
                (historyItem.catTyp as 'I' | 'E') ||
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
  // These are resolved items where ALL positions were resolved, so ItemEventCalculator skipped them entirely
  const addedEvents: ItemEvent[] = [];
  historyMap.forEach((historyItem) => {
    // Determine category for the new event
    const categoryKey = `${historyItem.catNm}_${historyItem.catTyp}`;
    const existingCategory = categoryMap.get(categoryKey);

    let category: Category;
    if (existingCategory) {
      // Category still exists, use it
      category = existingCategory;
    } else {
      // Category was deleted, create from history data
      // Note: clr is omitted - colors are computed dynamically from theme palette
      category = {
        id: historyItem.catId,
        nm: historyItem.catNm,
        typ: (historyItem.catTyp as 'I' | 'E') || 'E',
        bgt: '',
        icn: historyItem.icn || '',
        sort: 999,
        upd: new Date().toISOString(),
      };
    }

    // Create a new ItemEvent from the history item
    const newEvent: ItemEvent = {
      header: false,
      id: historyItem.id,
      index: 0, // Will be set by sorting/display logic
      schId: historyItem.schId || '', // Schedule ID (may be empty for old records)
      pos: historyItem.pos,
      nm: historyItem.nm,
      displayName: historyItem.nm,
      sort: 0, // Will be set by sorting/display logic
      amt: historyItem.amt,
      sts: ItemEventStatus.Resolved,
      stsFormatted: 'Resolved',
      dueOn: historyItem.due, // Use the original scheduled due date
      payOn: historyItem.pd || historyItem.due, // Use paid date if available
      adj: 0, // Difference between dueOn and payOn in days
      pdOn: historyItem.pd,
      des: historyItem.des,
      totals: [], // No running totals for added history events
      schedule: {} as any, // No schedule for resolved history events
      item: {} as Item, // Will be populated below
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
    newEvent.item = {
      id: historyItem.itmId,
      nm: historyItem.nm,
      act: historyItem.actId ?? '',
      cat: category.id,
      category: category,
      des: historyItem.des,
      bgt: '', // Budget ID not stored in history
      res: [historyItem.pos], // Mark as resolved
      auto: false,
      sch: [],
      sort: 0,
      account: account,
    };

    addedEvents.push(newEvent);
  });

  // Combine updated events with newly added events
  const allEvents = [...updatedEvents, ...addedEvents];

  // Sort by pay date (the actual/override date)
  allEvents.sort((a, b) => {
    const dateA = a.payOn;
    const dateB = b.payOn;
    return dateA.getTime() - dateB.getTime();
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
export function shouldQueryHistory(startDate: Date): boolean {
  const now = new Date();
  // Query history if the start date is in the past or today
  // This covers both fully past periods and periods that span past/present
  return startDate < now;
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
