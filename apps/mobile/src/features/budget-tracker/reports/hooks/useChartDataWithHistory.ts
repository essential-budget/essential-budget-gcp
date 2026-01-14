import { useState, useEffect, useMemo, useRef } from 'react';
import {
  ItemEvent,
  GridItemEvent,
  Category,
  HistoryItem,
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
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Track if we've loaded data for the current period - show spinner on period change
  const hasLoadedForPeriodRef = useRef(false);
  const lastPeriodRef = useRef<string | null>(null);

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

  // Fetch history data when period changes and history is needed
  useEffect(() => {
    // Create a key that identifies the current period selection
    const periodKey = `${period}-${offset}`;
    const isPeriodChange = lastPeriodRef.current !== null && lastPeriodRef.current !== periodKey;

    // Reset loaded state when user navigates to a different period
    if (isPeriodChange) {
      hasLoadedForPeriodRef.current = false;
      // Clear stale data from previous period so user sees spinner, not old data
      setHistoryItems([]);
    }
    lastPeriodRef.current = periodKey;

    // Clear error (but don't clear historyItems here - only on period change above)
    setError(null);

    // Skip if we shouldn't fetch history or service is not available
    if (!shouldFetchHistory || !budgetTrackerService) {
      setIsLoadingHistory(false);
      return;
    }

    // Fetch history data
    let cancelled = false;

    // Show spinner on initial load or when user changes period.
    // For background refreshes (same period, just itemEvents changed), keep existing data visible.
    if (!hasLoadedForPeriodRef.current) {
      setIsLoadingHistory(true);
    }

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
          hasLoadedForPeriodRef.current = true;
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Error fetching history for charts:', err);
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load resolved transactions',
          );
          // Don't clear historyItems on error - keep showing stale data rather than nothing
        }
      } finally {
        if (!cancelled) {
          setIsLoadingHistory(false);
        }
      }
    };

    // Debounce only when user is clicking through periods (to catch rapid clicks).
    // Skip debounce on initial load and background refresh for faster response.
    const debounceMs = isPeriodChange ? 150 : 0;
    const debounceTimeout = setTimeout(fetchHistory, debounceMs);

    // Cleanup: cancel pending fetch and clear timeout
    return () => {
      cancelled = true;
      clearTimeout(debounceTimeout);
    };
  }, [shouldFetchHistory, startDate, endDate, budgetTrackerService, period, offset]);

  // Merge history items into events
  const mergedEvents = useMemo(() => {
    if (!shouldFetchHistory || historyItems.length === 0) {
      return itemEvents;
    }
    // Filter out header events before merging
    const nonHeaderEvents = itemEvents.filter((e): e is ItemEvent => !e.header);
    const mergedNonHeaderEvents = mergeResolvedItemsIntoEvents(
      nonHeaderEvents,
      historyItems,
      accounts,
      categories,
    );
    // Re-add header events to maintain the original structure
    const headerEvents = itemEvents.filter(e => e.header);
    return [...headerEvents, ...mergedNonHeaderEvents] as GridItemEvent[];
  }, [itemEvents, historyItems, shouldFetchHistory, accounts, categories]);

  return {
    events: mergedEvents,
    isLoadingHistory,
    error,
  };
}
