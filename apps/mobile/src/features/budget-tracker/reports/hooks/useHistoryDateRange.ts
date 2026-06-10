import { useState, useEffect, useRef } from 'react';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryDateRange {
  earliestDate: Date | null;
  latestDate: Date | null;
}

interface UseHistoryDateRangeResult {
  /** Earliest history date, or null if no history exists. undefined while loading. */
  earliestHistoryDate: Date | null | undefined;
  /** Latest history date, or null if no history exists */
  latestHistoryDate: Date | null;
  /** Whether the date range is currently being fetched */
  isLoading: boolean;
  /** Error message if fetch failed */
  error: string | null;
}

/**
 * Hook that fetches the date range of history items for the current budget.
 * Used by charts to determine how far back the user can navigate.
 *
 * The date range is fetched once when the budget changes and cached.
 * If historyItems is provided, the hook will update the earliest date locally
 * if any history item has a date earlier than the fetched range (avoids refetch).
 *
 * Returns undefined for earliestHistoryDate while loading (to distinguish from null = no history).
 *
 * @param budgetTrackerService - Service to fetch history date range
 * @param historyItems - Optional history items to check for earlier dates
 * @returns Object with earliest/latest dates, loading state, and error
 */
export function useHistoryDateRange(
  budgetTrackerService: IBudgetTrackerService | null,
  historyItems?: HistoryItem[],
): UseHistoryDateRangeResult {
  const [dateRange, setDateRange] = useState<HistoryDateRange | undefined>(
    undefined,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track the last budget ID to refetch when it changes
  const lastBudgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!budgetTrackerService) {
      setDateRange(undefined);
      return;
    }

    // Get current budget ID from the service's observable
    const subscription = budgetTrackerService.selectedBudget$.subscribe(
      async (budget) => {
        const budgetId = budget?.id ?? null;

        // Only fetch if budget changed
        if (budgetId === lastBudgetIdRef.current) {
          return;
        }

        lastBudgetIdRef.current = budgetId;

        if (!budgetId) {
          setDateRange(undefined);
          return;
        }

        setIsLoading(true);
        setError(null);

        try {
          const result = await budgetTrackerService.getHistoryDateRange();
          // Check if we're still on the same budget (avoid race condition)
          if (budgetId === lastBudgetIdRef.current) {
            setDateRange(result);
          }
        } catch (err) {
          // Check if we're still on the same budget before setting error state
          if (budgetId === lastBudgetIdRef.current) {
            console.error('Failed to fetch history date range:', err);
            setError(
              err instanceof Error
                ? err.message
                : 'Failed to fetch history date range',
            );
            setDateRange({ earliestDate: null, latestDate: null });
          }
        } finally {
          // Check if we're still on the same budget before clearing loading state
          if (budgetId === lastBudgetIdRef.current) {
            setIsLoading(false);
          }
        }
      },
    );

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Update earliest date locally if history items contain an earlier date
  useEffect(() => {
    if (!historyItems?.length || !dateRange) return;

    // Find the earliest date in the provided history items
    let earliestInItems: Date | null = null;
    for (const item of historyItems) {
      const itemDate = item.payOn || item.due;
      if (itemDate && (!earliestInItems || itemDate < earliestInItems)) {
        earliestInItems = itemDate;
      }
    }

    // Update local state if we found an earlier date
    if (earliestInItems) {
      if (!dateRange.earliestDate || earliestInItems < dateRange.earliestDate) {
        setDateRange((prev) =>
          prev
            ? {
                ...prev,
                earliestDate: earliestInItems,
              }
            : prev,
        );
      }
    }
  }, [historyItems, dateRange]);

  return {
    earliestHistoryDate: dateRange?.earliestDate,
    latestHistoryDate: dateRange?.latestDate ?? null,
    isLoading,
    error,
  };
}
