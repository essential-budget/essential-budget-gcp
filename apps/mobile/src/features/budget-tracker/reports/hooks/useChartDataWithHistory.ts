import { useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore } from 'react';
import {
  ItemEvent,
  GridItemEvent,
  Category,
  HistoryItem,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { PeriodType } from '../components/charts/PeriodSelector';
import { getDateRangeForPeriod } from '../utils/chartUtils';
import {
  mergeResolvedItemsIntoEvents,
  shouldQueryHistory,
  normalizeDateRange,
} from '../utils/chartDataMerger';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { DateUtils } from '@my-eb-app/shared';

interface UseChartDataWithHistoryResult {
  events: GridItemEvent[];
  historyItems: HistoryItem[];
  isLoadingHistory: boolean;
  error: string | null;
}

/**
 * Hook that fetches and merges resolved history items into calculated events for charts.
 * Only queries history when the selected period includes past or current dates.
 *
 * @param itemEvents - Calculated item events from ItemEventCalculator
 * @param period - Selected time period for the chart
 * @param offset - Period offset (0 for current, negative for past, positive for future)
 * @param categories - Categories for determining pay periods and validation
 * @param budgetTrackerService - Service to access history repository
 * @param accounts - Current accounts for validation (optional)
 * @returns Object with merged events, loading state, and error state
 */
export function useChartDataWithHistory(
  itemEvents: GridItemEvent[],
  period: PeriodType,
  offset: number,
  categories: Category[],
  budgetTrackerService: IBudgetTrackerService | null,
  accounts?: any[],
): UseChartDataWithHistoryResult {
  // Never show spinner - fetch history in background and merge when ready
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastPeriodRef = useRef<string | null>(null);
  // Track if current period has been fetched (successfully or with error) to prevent re-fetching loops
  const hasFetchedCurrentPeriodRef = useRef(false);

  // Store previous merged events to avoid unnecessary re-renders
  const prevMergedEventsRef = useRef<GridItemEvent[]>([]);

  // Track optimistically resolved events for immediate UI feedback
  // Uses useSyncExternalStore for synchronous reads from the BehaviorSubject
  const emptyMap = useMemo(() => new Map<string, ItemEvent>(), []);

  const subscribeToOptimistic = useCallback(
    (onStoreChange: () => void) => {
      if (!budgetTrackerService) return () => {};
      const subscription = budgetTrackerService.optimisticallyResolved$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [budgetTrackerService],
  );

  const getOptimisticSnapshot = useCallback(() => {
    if (!budgetTrackerService) return emptyMap;
    return budgetTrackerService.getOptimisticallyResolved();
  }, [budgetTrackerService, emptyMap]);

  const optimisticallyResolved = useSyncExternalStore(
    subscribeToOptimistic,
    getOptimisticSnapshot,
  );

  // Calculate date range for the selected period
  const { startDate, endDate } = useMemo(() => {
    return getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      offset,
    );
  }, [period, offset, itemEvents, categories]);

  // Determine if we should query history
  const shouldFetchHistory = useMemo(() => {
    return shouldQueryHistory(startDate);
  }, [startDate]);

  // Subscribe to SSE history updates to immediately incorporate new resolved items
  // This prevents race conditions where optimistic state is stale
  useEffect(() => {
    if (!budgetTrackerService) return;

    const subscription = budgetTrackerService.historyItemsAdded$.subscribe({
      next: (newHistoryItems: HistoryItem[]) => {
        if (newHistoryItems.length === 0) return;

        // Filter to only items within our date range
        const { start, end } = normalizeDateRange(startDate, endDate);
        const relevantItems = newHistoryItems.filter((item: HistoryItem) => {
          const itemDate = DateUtils.toDateAtNoon(item.pd || item.due);
          return itemDate >= start && itemDate < end;
        });

        if (relevantItems.length === 0) return;

        // Merge new items into existing history (avoiding duplicates)
        setHistoryItems((prev) => {
          const existingIds = new Set(prev.map((h) => h.id));
          const newItems = relevantItems.filter((h: HistoryItem) => !existingIds.has(h.id));
          if (newItems.length === 0) return prev;
          return [...prev, ...newItems];
        });
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService, startDate, endDate]);

  // Fetch history data when period changes and history is needed
  useEffect(() => {
    // Create a key that identifies the current period and date range
    // Include date range because it can change even with same period/offset (e.g., pay period shifts)
    const periodKey = `${period}-${offset}-${startDate.getTime()}-${endDate.getTime()}`;
    const isPeriodChange = lastPeriodRef.current !== null && lastPeriodRef.current !== periodKey;

    // Clear stale history and error from previous period (don't show old data with new events)
    if (isPeriodChange) {
      setHistoryItems([]);
      setError(null);
      hasFetchedCurrentPeriodRef.current = false;
    }
    lastPeriodRef.current = periodKey;

    // Skip if we shouldn't fetch history or service is not available
    if (!shouldFetchHistory || !budgetTrackerService) {
      return;
    }

    // Skip if we've already fetched (or errored) for this period to prevent loops
    if (hasFetchedCurrentPeriodRef.current) {
      return;
    }

    // Fetch history data
    let cancelled = false;

    const fetchHistory = async () => {
      try {
        // Normalize date range for consistent queries
        const { start, end } = normalizeDateRange(startDate, endDate);

        // Get the history repository from the service
        const historyRepo = budgetTrackerService.getHistoryRepository();

        if (!historyRepo) {
          throw new Error('History repository not available');
        }

        // Fetch resolved items for the date range
        const items = await historyRepo.getResolvedItemsForDateRange(
          start,
          end,
        );

        if (!cancelled) {
          setHistoryItems(items);
          setError(null);
          hasFetchedCurrentPeriodRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load resolved transactions',
          );
          // Mark as fetched even on error to prevent re-fetch loops
          hasFetchedCurrentPeriodRef.current = true;
        }
      }
    };

    // Small debounce to catch rapid period changes
    const debounceMs = isPeriodChange ? 100 : 0;
    const debounceTimeout = setTimeout(fetchHistory, debounceMs);

    // Cleanup: cancel pending fetch and clear timeout
    return () => {
      cancelled = true;
      clearTimeout(debounceTimeout);
    };
  }, [shouldFetchHistory, startDate, endDate, budgetTrackerService, period, offset]);

  // Merge history items and apply optimistic resolutions
  const mergedEvents = useMemo(() => {
    // Filter out header events before processing
    const nonHeaderEvents = itemEvents.filter((e): e is ItemEvent => !e.header);
    const headerEvents = itemEvents.filter((e) => e.header);

    // Step 1: Merge history items if available
    let processedEvents: ItemEvent[];
    if (shouldFetchHistory && historyItems.length > 0) {
      processedEvents = mergeResolvedItemsIntoEvents(
        nonHeaderEvents,
        historyItems,
        accounts,
        categories,
      );
    } else {
      processedEvents = nonHeaderEvents;
    }

    // Step 2: Apply optimistic resolutions
    // This provides immediate UI feedback before the API/SSE cycle completes
    if (optimisticallyResolved.size > 0) {
      // Build map of history items by key for data lookup
      const historyByKey = new Map(
        historyItems.map((h) => [`${h.itmId}_${h.pos}`, h]),
      );

      // Build maps for current account/category data
      const accountMap = new Map(accounts?.map((a) => [a.id, a]) ?? []);
      const categoryMap = new Map(categories?.map((c) => [c.id, c]) ?? []);

      // Track which events are already in the processed list (by itemId_pos key)
      const existingEventKeys = new Set(
        processedEvents.map((e) => `${e.item.id}_${e.pos}`),
      );

      // Replace history-derived events with optimistic events when we have both.
      // This preserves the original event structure (especially `id`) to prevent
      // chart re-layout when history confirms an optimistic resolution.
      processedEvents = processedEvents.map((event) => {
        const eventKey = `${event.item.id}_${event.pos}`;
        const optimisticEvent = optimisticallyResolved.get(eventKey);

        if (optimisticEvent) {
          // We have an optimistic event for this key
          const historyItem = historyByKey.get(eventKey);

          // Use optimistic event structure but apply history data if available
          const currentAccount = accountMap.get(optimisticEvent.item.act);
          const currentCategory = categoryMap.get(optimisticEvent.item.cat);

          return {
            ...optimisticEvent,
            // Apply actual data from history if confirmed
            amt: historyItem?.amt ?? optimisticEvent.amt,
            payOn: historyItem?.pd
              ? DateUtils.toDateAtNoon(historyItem.pd)
              : optimisticEvent.payOn,
            pdOn: historyItem?.pd ?? optimisticEvent.pdOn,
            sts: ItemEventStatus.Resolved,
            stsFormatted: 'Resolved',
            fromHistory: true,
            item: {
              ...optimisticEvent.item,
              account: currentAccount ?? optimisticEvent.item.account,
              category: currentCategory ?? optimisticEvent.item.category,
            },
          };
        }

        // No optimistic event - return as-is (could be from history or scheduled)
        return event;
      });

      // Add back any optimistic events that were removed from itemEvents
      // This happens when ItemEventState recalculates after SSE updates the item's res array
      for (const [eventKey, optimisticEvent] of optimisticallyResolved) {
        // Skip if already in processed list
        if (existingEventKeys.has(eventKey)) continue;

        // Update account and category to current data (avoids stale object references)
        const currentAccount = accountMap.get(optimisticEvent.item.act);
        const currentCategory = categoryMap.get(optimisticEvent.item.cat);
        const historyItem = historyByKey.get(eventKey);

        // Event was removed - add it back with resolved status and history data if available
        processedEvents.push({
          ...optimisticEvent,
          amt: historyItem?.amt ?? optimisticEvent.amt,
          payOn: historyItem?.pd
            ? DateUtils.toDateAtNoon(historyItem.pd)
            : optimisticEvent.payOn,
          pdOn: historyItem?.pd ?? optimisticEvent.pdOn,
          sts: ItemEventStatus.Resolved,
          stsFormatted: 'Resolved',
          fromHistory: true,
          item: {
            ...optimisticEvent.item,
            account: currentAccount ?? optimisticEvent.item.account,
            category: currentCategory ?? optimisticEvent.item.category,
          },
        });
      }

      // Re-sort by payOn date with stable secondary key to ensure deterministic order
      // This prevents layout changes when events with same payOn are reordered
      processedEvents.sort((a, b) => {
        const dateCompare = a.payOn.getTime() - b.payOn.getTime();
        if (dateCompare !== 0) return dateCompare;
        // Secondary sort by event ID for stability
        return a.id.localeCompare(b.id);
      });
    }

    // Re-add header events to maintain the original structure
    const newMergedEvents = [...headerEvents, ...processedEvents] as GridItemEvent[];

    // Check if events are equivalent to previous to avoid unnecessary re-renders
    // Compare: length, event IDs in order, and key properties that affect chart layout
    const prevEvents = prevMergedEventsRef.current;
    const isEquivalent = (() => {
      if (prevEvents.length !== newMergedEvents.length) return false;

      for (let i = 0; i < newMergedEvents.length; i++) {
        const prev = prevEvents[i];
        const curr = newMergedEvents[i];

        // Skip header comparison
        if (curr.header) {
          if (!prev.header) return false;
          continue;
        }

        const prevEvent = prev as ItemEvent;
        const currEvent = curr as ItemEvent;

        // Compare key properties that affect chart layout and display
        // These include both base properties and change-overridden properties
        if (
          prevEvent.id !== currEvent.id ||
          prevEvent.amt !== currEvent.amt ||
          prevEvent.sts !== currEvent.sts ||
          prevEvent.nm !== currEvent.nm || // Event name (can be overridden by change)
          prevEvent.des !== currEvent.des || // Description (can be overridden by change)
          prevEvent.sort !== currEvent.sort || // Sort order (can be overridden by change)
          prevEvent.payOn?.getTime() !== currEvent.payOn?.getTime() || // Pay date (can be overridden by change)
          prevEvent.pdOn?.getTime() !== currEvent.pdOn?.getTime() || // Paid date
          prevEvent.item?.id !== currEvent.item?.id ||
          prevEvent.item?.nm !== currEvent.item?.nm ||
          prevEvent.item?.act !== currEvent.item?.act ||
          prevEvent.item?.cat !== currEvent.item?.cat ||
          prevEvent.item?.account?.nm !== currEvent.item?.account?.nm ||
          prevEvent.item?.category?.nm !== currEvent.item?.category?.nm ||
          prevEvent.fromHistory !== currEvent.fromHistory ||
          // Compare change object - any change field could affect display
          prevEvent.change?.nm !== currEvent.change?.nm ||
          prevEvent.change?.des !== currEvent.change?.des ||
          prevEvent.change?.amt !== currEvent.change?.amt ||
          prevEvent.change?.sts !== currEvent.change?.sts ||
          prevEvent.change?.sort !== currEvent.change?.sort ||
          prevEvent.change?.cat !== currEvent.change?.cat ||
          prevEvent.change?.act !== currEvent.change?.act ||
          prevEvent.change?.payOn?.getTime() !== currEvent.change?.payOn?.getTime() ||
          prevEvent.change?.pdOn?.getTime() !== currEvent.change?.pdOn?.getTime() ||
          // Deep compare transactions (check length and content)
          prevEvent.change?.txs?.length !== currEvent.change?.txs?.length ||
          JSON.stringify(prevEvent.change?.txs) !== JSON.stringify(currEvent.change?.txs)
        ) {
          return false;
        }
      }
      return true;
    })();

    if (isEquivalent) {
      return prevEvents;
    }

    // Update ref with new events
    prevMergedEventsRef.current = newMergedEvents;
    return newMergedEvents;
  }, [itemEvents, historyItems, shouldFetchHistory, accounts, categories, optimisticallyResolved]);

  return {
    events: mergedEvents,
    historyItems,
    // Never show loading spinner - history loads in background
    isLoadingHistory: false,
    error,
  };
}
