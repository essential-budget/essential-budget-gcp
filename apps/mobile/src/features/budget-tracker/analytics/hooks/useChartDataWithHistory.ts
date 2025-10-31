import { useState, useEffect, useMemo } from 'react';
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
    return shouldQueryHistory(startDate, endDate);
  }, [startDate, endDate]);

  // Fetch history data when period changes and history is needed
  useEffect(() => {
    // Reset state
    setHistoryItems([]);
    setError(null);

    // Skip if we shouldn't fetch history or service is not available
    if (!shouldFetchHistory || !budgetTrackerService) {
      setIsLoadingHistory(false);
      return;
    }

    // Fetch history data
    let cancelled = false;
    setIsLoadingHistory(true);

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
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Error fetching history for charts:', err);
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load resolved transactions',
          );
          setHistoryItems([]);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingHistory(false);
        }
      }
    };

    fetchHistory();

    // Cleanup function
    return () => {
      cancelled = true;
    };
  }, [shouldFetchHistory, startDate, endDate, budgetTrackerService]);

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
