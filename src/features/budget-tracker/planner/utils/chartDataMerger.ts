import { ItemEvent, HistoryItem, ItemEventStatus } from '@/features/budget-tracker/types';
import { Timestamp } from 'firebase/firestore';

/**
 * Merges resolved items from history into calculated item events for charts.
 * This allows charts to display actual amounts for resolved transactions
 * while maintaining pay period boundaries based on the original due dates.
 * 
 * @param itemEvents - Calculated item events from ItemEventCalculator
 * @param historyItems - Resolved items from history within the date range
 * @returns Item events with resolved amounts replaced from history
 */
export function mergeResolvedItemsIntoEvents(
  itemEvents: ItemEvent[],
  historyItems: HistoryItem[]
): ItemEvent[] {
  // If no history items, return original events
  if (!historyItems || historyItems.length === 0) {
    return itemEvents;
  }

  // Create a map of history items by itemId and position for quick lookup
  const historyMap = new Map<string, HistoryItem>();
  historyItems.forEach(historyItem => {
    // Key is combination of itemId and position
    const key = `${historyItem.itmId}_${historyItem.pos}`;
    historyMap.set(key, historyItem);
  });

  // Map through events and replace with history data where available
  return itemEvents.map(event => {
    // Skip if event is already marked as resolved or deleted
    if (event.sts === ItemEventStatus.Resolved || event.sts === ItemEventStatus.Deleted) {
      return event;
    }

    // Look for matching history item
    const key = `${event.item.id}_${event.pos}`;
    const historyItem = historyMap.get(key);

    if (historyItem) {
      // Create a new event with actual amount from history
      return {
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
    }

    return event;
  });
}

/**
 * Checks if history should be queried for the given date range.
 * History is only needed if the period includes past or current dates.
 * 
 * @param startDate - Start of the period
 * @param endDate - End of the period
 * @returns True if history should be queried
 */
export function shouldQueryHistory(startDate: Date, endDate: Date): boolean {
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
export function normalizeDateRange(startDate: Date, endDate: Date): { start: Date; end: Date } {
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);
  
  const end = new Date(endDate);
  // If end date is already at midnight, keep it
  // Otherwise, move to start of next day
  if (end.getHours() !== 0 || end.getMinutes() !== 0 || end.getSeconds() !== 0) {
    end.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() + 1);
  }
  
  return { start, end };
}