import {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  useSyncExternalStore,
} from 'react';
import {
  FlowEvent,
  GridFlowEvent,
  Category,
  HistoryItem,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { PeriodType } from '../components/charts/PeriodSelector';
import { getDateRangeForPeriod } from '../utils/chartUtils';
import {
  mergeResolvedItemsIntoEvents,
  shouldQueryHistory,
  normalizeDateRange,
} from '../utils/chartDataMerger';
import {
  getYearsForDateRange,
  buildYearLoadingMessage,
} from '../utils/yearRangeUtils';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Loading state for year-based history cache operations.
 */
export interface ChartHistoryLoadingState {
  isLoading: boolean;
  message: string | null;
  error: Error | null;
}

interface UseChartDataWithHistoryResult {
  events: GridFlowEvent[];
  historyItems: HistoryItem[];
  /** @deprecated Use historyLoadingState.isLoading instead */
  isLoadingHistory: boolean;
  error: string | null;
  // Year-based loading state
  historyLoadingState: ChartHistoryLoadingState;
  // Convenience accessors
  isLoadingYears: boolean;
  loadingYearsMessage: string | null;
  loadingYearsError: Error | null;
}

/**
 * Hook that fetches and merges resolved history items into calculated events for charts.
 * Only queries history when the selected period includes past or current dates.
 *
 * @param itemEvents - Calculated item events from FlowEventCalculator
 * @param period - Selected time period for the chart
 * @param offset - Period offset (0 for current, negative for past, positive for future)
 * @param categories - Categories for determining pay periods and validation
 * @param budgetTrackerService - Service to access history repository
 * @param accounts - Current accounts for validation (optional)
 * @returns Object with merged events, loading state, and error state
 */
export function useChartDataWithHistory(
  itemEvents: GridFlowEvent[],
  period: PeriodType,
  offset: number,
  categories: Category[],
  budgetTrackerService: IBudgetTrackerService | null,
  accounts?: any[],
  /** Optional date range override - when provided, uses this instead of calculating from itemEvents.
   * Useful for pay period mode where the caller has already calculated boundaries using combined events. */
  dateRangeOverride?: { startDate: Date; endDate: Date },
): UseChartDataWithHistoryResult {
  // Never show spinner - fetch history in background and merge when ready
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lastPeriodRef = useRef<string | null>(null);
  // Track if current period has been fetched (successfully or with error) to prevent re-fetching loops
  const hasFetchedCurrentPeriodRef = useRef(false);

  // New state for year-based loading
  const [historyLoadingState, setHistoryLoadingState] =
    useState<ChartHistoryLoadingState>({
      isLoading: false,
      message: null,
      error: null,
    });

  // Incremented on SSE reconnect to force the fetch effect to re-run.
  // Without this, stale historyItems would persist if no other deps change.
  const [reconnectGeneration, setReconnectGeneration] = useState(0);
  const isReconnectRefetchRef = useRef(false);

  // Store previous merged events to avoid unnecessary re-renders
  const prevMergedEventsRef = useRef<GridFlowEvent[]>([]);

  // Track optimistically resolved events for immediate UI feedback
  // Uses useSyncExternalStore for synchronous reads from the BehaviorSubject
  const emptyMap = useMemo(() => new Map<string, FlowEvent>(), []);
  // Second empty map for optimistic undo state (now also stores full events)
  const emptyUndoMap = useMemo(() => new Map<string, FlowEvent>(), []);

  const subscribeToOptimistic = useCallback(
    (onStoreChange: () => void) => {
      if (!budgetTrackerService) return () => {};
      const subscription =
        budgetTrackerService.optimisticallyResolved$.subscribe(onStoreChange);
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

  // Subscribe to optimistically unresolved events (events being undone)
  const subscribeToOptimisticUndo = useCallback(
    (onStoreChange: () => void) => {
      if (!budgetTrackerService) return () => {};
      const subscription =
        budgetTrackerService.optimisticallyUnresolved$.subscribe(onStoreChange);
      return () => subscription.unsubscribe();
    },
    [budgetTrackerService],
  );

  const getOptimisticUndoSnapshot = useCallback(() => {
    if (!budgetTrackerService) return emptyUndoMap;
    return budgetTrackerService.getOptimisticallyUnresolved();
  }, [budgetTrackerService, emptyUndoMap]);

  const optimisticallyUnresolved = useSyncExternalStore(
    subscribeToOptimisticUndo,
    getOptimisticUndoSnapshot,
  );

  // Calculate date range for the selected period
  // Use override if provided (e.g., for pay period mode with resolved income)
  const { startDate, endDate } = useMemo(() => {
    if (dateRangeOverride) {
      return dateRangeOverride;
    }
    return getDateRangeForPeriod(
      period,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      offset,
    );
  }, [period, offset, itemEvents, categories, dateRangeOverride]);

  // Determine if we should query history
  const shouldFetchHistory = useMemo(() => {
    return shouldQueryHistory(startDate);
  }, [startDate]);

  // Calculate years needed for the current period (for cache-based fetching)
  const yearsNeeded = useMemo(() => {
    if (!startDate || !endDate || !shouldFetchHistory) return [];
    return getYearsForDateRange(startDate, endDate);
  }, [startDate, endDate, shouldFetchHistory]);

  // === CRITICAL: Compute loading state SYNCHRONOUSLY ===
  // This must be computed during render (not in an effect) so that the chart
  // shows a loading spinner immediately when navigating to an uncached year,
  // preventing the flash of empty/stale data before the spinner appears.
  //
  // NOTE: historyItems is included as a dependency even though it's not directly used.
  // This is intentional - when the fetch completes, the effect updates historyItems,
  // which triggers this useMemo to re-run and detect that the cache is now populated.
  // Without this dependency, isCacheMiss would stay true forever after page refresh.
  // Track if we've completed a fetch for the current period (to avoid showing spinner after tab switch)
  const [hasFetchedForPeriod, setHasFetchedForPeriod] = useState(false);

  const isCacheMiss = useMemo(() => {
    // Don't need to fetch history - not loading
    if (!shouldFetchHistory || yearsNeeded.length === 0) {
      return false;
    }
    // If we already have history items loaded, don't show loading state
    // This prevents spinner from appearing on tab switch when data is already loaded
    if (historyItems.length > 0) {
      return false;
    }
    // If we've already fetched for this period (even if no items), don't show loading
    if (hasFetchedForPeriod) {
      return false;
    }
    // Service not ready yet but we need history - treat as loading
    if (!budgetTrackerService) {
      return true;
    }
    // Service ready - check cache
    return !budgetTrackerService.areHistoryYearsCached(yearsNeeded);
  }, [
    shouldFetchHistory,
    yearsNeeded,
    budgetTrackerService,
    historyItems,
    hasFetchedForPeriod,
  ]);

  // Compute loading message synchronously for cache miss
  const cacheMissMessage = useMemo(() => {
    if (!isCacheMiss) return null;
    return buildYearLoadingMessage(yearsNeeded);
  }, [isCacheMiss, yearsNeeded]);

  // Subscribe to SSE history updates to immediately incorporate new resolved items
  // This prevents race conditions where optimistic state is stale
  // CRITICAL: Do NOT include startDate/endDate in dependencies - this would cause the
  // subscription to be recreated on every period navigation, creating a gap where
  // SSE events can be lost. Instead, add all items to state and let useMemo filter.
  useEffect(() => {
    if (!budgetTrackerService) return;

    const subscription = budgetTrackerService.historyItemsAdded$.subscribe({
      next: (newHistoryItems: HistoryItem[]) => {
        if (newHistoryItems.length === 0) return;

        // Add ALL incoming history items to state - don't filter by date range here.
        // The useMemo below filters by current period's date range.
        // This ensures SSE events are never lost due to subscription recreation timing.
        setHistoryItems((prev) => {
          const existingIds = new Set(prev.map((h) => h.id));
          const newItems = newHistoryItems.filter(
            (h: HistoryItem) => !existingIds.has(h.id),
          );
          if (newItems.length === 0) return prev;
          return [...prev, ...newItems];
        });
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]); // Only depends on service - subscription persists across period changes

  // Subscribe to SSE history removals to immediately remove undone items from local state
  useEffect(() => {
    if (!budgetTrackerService) return;

    const subscription = budgetTrackerService.historyItemsRemoved$.subscribe({
      next: (removedIds: string[]) => {
        if (removedIds.length === 0) return;

        // Remove items from local state
        setHistoryItems((prev) => {
          const idsToRemove = new Set(removedIds);
          const filtered = prev.filter((h) => !idsToRemove.has(h.id));
          // Only update if something was actually removed
          if (filtered.length === prev.length) return prev;
          return filtered;
        });
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to SSE reconnection to reset state and refetch history
  // This ensures data consistency after connection recovery
  useEffect(() => {
    if (!budgetTrackerService) return;

    const subscription = budgetTrackerService.sseReconnected$.subscribe({
      next: () => {
        console.info('[SSE] Reconnected: resetting chart history state');

        // Reset fetch flags to allow refetch — but keep existing historyItems
        // so the chart continues displaying current data while the refetch
        // happens in the background. React will re-render seamlessly when
        // new data arrives (no visible flash/refresh).
        setHasFetchedForPeriod(false);
        hasFetchedCurrentPeriodRef.current = false;
        setHistoryLoadingState({
          isLoading: false,
          message: null,
          error: null,
        });
        lastPeriodRef.current = null;

        // Bump reconnectGeneration to force the fetch effect to re-run.
        // The service's year cache is already cleared by BudgetTrackerService,
        // so the effect will see an empty cache and refetch from the network.
        // Mark as background refetch so the loading spinner is suppressed.
        isReconnectRefetchRef.current = true;
        setReconnectGeneration((g) => g + 1);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Load history from cache when period changes (cache-based approach)
  useEffect(() => {
    // Create a key that identifies the current period and date range
    // Include date range because it can change even with same period/offset (e.g., pay period shifts)
    const periodKey = `${period}-${offset}-${startDate.getTime()}-${endDate.getTime()}`;
    const isPeriodChange =
      lastPeriodRef.current !== null && lastPeriodRef.current !== periodKey;

    // Skip if we shouldn't fetch history, no years needed, or service is not available
    if (
      !shouldFetchHistory ||
      yearsNeeded.length === 0 ||
      !budgetTrackerService
    ) {
      // Clear stale history on period change when not fetching
      if (isPeriodChange) {
        setHistoryItems([]);
        setError(null);
        setHistoryLoadingState({
          isLoading: false,
          message: null,
          error: null,
        });
        hasFetchedCurrentPeriodRef.current = false;
        setHasFetchedForPeriod(false);
      }
      lastPeriodRef.current = periodKey;
      return;
    }

    // === CRITICAL: Check cache SYNCHRONOUSLY before clearing history ===
    // This prevents the double-render issue where charts first render without
    // resolved events, then re-render with them after async state update.
    if (
      isPeriodChange &&
      budgetTrackerService.areHistoryYearsCached(yearsNeeded)
    ) {
      // Cache hit - read synchronously and update state directly
      const cachedItems =
        budgetTrackerService.getHistoryItemsForYears(yearsNeeded);
      const { start, end } = normalizeDateRange(startDate, endDate);
      const filteredItems = cachedItems.filter((item) => {
        // Use payOn (effective/displayed date) for filtering, falling back to due
        const itemDate = DateUtils.toDateAtNoon(item.payOn || item.due);
        return itemDate >= start && itemDate < end;
      });

      // Update history directly (no intermediate empty state)
      setHistoryItems(filteredItems);
      setError(null);
      setHistoryLoadingState({ isLoading: false, message: null, error: null });
      hasFetchedCurrentPeriodRef.current = true;
      setHasFetchedForPeriod(true);
      lastPeriodRef.current = periodKey;
      return;
    }

    // Cache miss - clear stale history and fetch asynchronously
    if (isPeriodChange) {
      setHistoryItems([]);
      setError(null);
      setHistoryLoadingState({ isLoading: false, message: null, error: null });
      hasFetchedCurrentPeriodRef.current = false;
      setHasFetchedForPeriod(false);
    }
    lastPeriodRef.current = periodKey;

    // Skip if we've already fetched (or errored) for this period to prevent loops
    if (hasFetchedCurrentPeriodRef.current) {
      // Ensure loading state is cleared and hasFetchedForPeriod is set
      // (handles edge case where cache might report miss after tab switch in Ionic)
      if (historyLoadingState.isLoading) {
        setHistoryLoadingState({
          isLoading: false,
          message: null,
          error: null,
        });
      }
      if (!hasFetchedForPeriod) {
        setHasFetchedForPeriod(true);
      }
      return;
    }

    let isCancelled = false;

    const loadFromCache = async () => {
      // Check if all years are already cached (may have been cached since effect started)
      if (budgetTrackerService.areHistoryYearsCached(yearsNeeded)) {
        // Read from cache and filter to current period
        const cachedItems =
          budgetTrackerService.getHistoryItemsForYears(yearsNeeded);
        const { start, end } = normalizeDateRange(startDate, endDate);
        const filteredItems = cachedItems.filter((item) => {
          // Use payOn (effective/displayed date) for filtering, falling back to due
          const itemDate = DateUtils.toDateAtNoon(item.payOn || item.due);
          return itemDate >= start && itemDate < end;
        });

        if (!isCancelled) {
          setHistoryItems(filteredItems);
          setError(null);
          setHistoryLoadingState({
            isLoading: false,
            message: null,
            error: null,
          });
          hasFetchedCurrentPeriodRef.current = true;
          setHasFetchedForPeriod(true);
        }
        isReconnectRefetchRef.current = false;
        return;
      }

      // Show loading state while fetching years (skip for background reconnect refetches
      // so existing chart data stays visible without a spinner)
      if (!isCancelled && !isReconnectRefetchRef.current) {
        setHistoryLoadingState({
          isLoading: true,
          message: buildYearLoadingMessage(yearsNeeded),
          error: null,
        });
      }

      try {
        const result =
          await budgetTrackerService.ensureHistoryYearsCached(yearsNeeded);

        if (isCancelled) return;

        if (result.success) {
          // Read from cache and filter to current period
          const cachedItems =
            budgetTrackerService.getHistoryItemsForYears(yearsNeeded);
          const { start, end } = normalizeDateRange(startDate, endDate);
          const filteredItems = cachedItems.filter((item) => {
            // Use payOn (effective/displayed date) for filtering, falling back to due
            const itemDate = DateUtils.toDateAtNoon(item.payOn || item.due);
            return itemDate >= start && itemDate < end;
          });

          setHistoryItems(filteredItems);
          setError(null);
          setHistoryLoadingState({
            isLoading: false,
            message: null,
            error: null,
          });
          hasFetchedCurrentPeriodRef.current = true;
          setHasFetchedForPeriod(true);
        } else {
          setHistoryLoadingState({
            isLoading: false,
            message: null,
            error: result.error ?? new Error('Failed to load history'),
          });
          setError(result.error?.message ?? 'Failed to load history');
          hasFetchedCurrentPeriodRef.current = true;
          setHasFetchedForPeriod(true);
        }
      } catch (err) {
        if (isCancelled) return;

        const error = err instanceof Error ? err : new Error(String(err));
        console.error(
          '[useChartDataWithHistory] Failed to load from cache:',
          error,
        );

        setHistoryLoadingState({
          isLoading: false,
          message: null,
          error,
        });
        setError(error.message);
        hasFetchedCurrentPeriodRef.current = true;
        setHasFetchedForPeriod(true);
      } finally {
        isReconnectRefetchRef.current = false;
      }
    };

    // Small debounce to catch rapid period changes (only when fetching from network)
    const debounceMs = isPeriodChange ? 100 : 0;
    const debounceTimeout = setTimeout(loadFromCache, debounceMs);

    return () => {
      isCancelled = true;
      clearTimeout(debounceTimeout);
    };
  }, [
    shouldFetchHistory,
    yearsNeeded,
    startDate,
    endDate,
    budgetTrackerService,
    period,
    offset,
    reconnectGeneration,
  ]);

  // Merge history items and apply optimistic resolutions
  const mergedEvents = useMemo(() => {
    // Filter out header events before processing
    const nonHeaderEvents = itemEvents.filter((e): e is FlowEvent => !e.header);
    const headerEvents = itemEvents.filter((e) => e.header);

    // === CRITICAL: Read history from cache synchronously ===
    // This prevents the double-render flicker when navigating between cached periods.
    // Without this, the sequence would be:
    //   1. itemEvents changes → useMemo runs with stale historyItems
    //   2. Effect runs → updates historyItems state
    //   3. useMemo runs again with correct historyItems
    // By reading from cache here, we get correct data on the first render.
    const { start, end } = normalizeDateRange(startDate, endDate);
    let currentHistoryItems: HistoryItem[];
    let allCachedHistory: HistoryItem[] = [];
    if (
      shouldFetchHistory &&
      budgetTrackerService?.areHistoryYearsCached(yearsNeeded)
    ) {
      allCachedHistory =
        budgetTrackerService.getHistoryItemsForYears(yearsNeeded);
      currentHistoryItems = allCachedHistory.filter((item) => {
        // Use payOn (effective/displayed date) for filtering, falling back to due
        const itemDate = DateUtils.toDateAtNoon(item.payOn || item.due);
        return itemDate >= start && itemDate < end;
      });
    } else {
      // Cache not ready - filter historyItems state by date range.
      // The SSE subscription adds all history rows without filtering to avoid race conditions,
      // so we must filter here to ensure only items in the current period are used.
      currentHistoryItems = historyItems.filter((item) => {
        const itemDate = DateUtils.toDateAtNoon(item.payOn || item.due);
        return itemDate >= start && itemDate < end;
      });
    }

    // Create a lookup map from ALL cached history for payOn correction.
    // This handles resolved events whose history is in a different period
    // (e.g., when an event was moved to an earlier period before being resolved).
    // Key includes schId to distinguish between different schedules with same position
    // (e.g., multiple one-time schedules all with pos=1).
    // Old history entries without schId use itemId_pos as fallback key.
    const allHistoryLookup =
      allCachedHistory.length > 0
        ? new Map(
            allCachedHistory.map((h) => {
              const itemKey = h.flowId || `orphan_${h.id}`;
              return [
                h.schId
                  ? `${itemKey}_${h.schId}_${h.pos}`
                  : `${itemKey}_${h.pos}`,
                h,
              ];
            }),
          )
        : undefined;

    // Step 1: Merge history items if available
    // Filter out history rows that are being undone (optimistically unresolved)
    let processedEvents: FlowEvent[];
    if (
      shouldFetchHistory &&
      (currentHistoryItems.length > 0 || allHistoryLookup)
    ) {
      // Exclude history items that are being undone to prevent double-counting
      // Check both key formats for backward compatibility (optimistic state uses itemId_schId_pos)
      const filteredHistoryItems =
        optimisticallyUnresolved.size > 0
          ? currentHistoryItems.filter((h) => {
              const itemKey = h.flowId || `orphan_${h.id}`;
              const keyWithSchId = h.schId
                ? `${itemKey}_${h.schId}_${h.pos}`
                : null;
              const keyWithoutSchId = `${itemKey}_${h.pos}`;
              return !(
                (keyWithSchId && optimisticallyUnresolved.has(keyWithSchId)) ||
                optimisticallyUnresolved.has(keyWithoutSchId)
              );
            })
          : currentHistoryItems;

      processedEvents = mergeResolvedItemsIntoEvents(
        nonHeaderEvents,
        filteredHistoryItems,
        accounts,
        categories,
        allHistoryLookup,
      );
    } else {
      processedEvents = nonHeaderEvents;
    }

    // Step 2: Apply optimistic resolutions
    // This provides immediate UI feedback before the API/SSE cycle completes
    if (optimisticallyResolved.size > 0) {
      // Build map of history items by key for data lookup
      // Use currentHistoryItems (from cache) to ensure consistency
      // Key includes schId to distinguish between different schedules with same position
      const historyByKey = new Map(
        currentHistoryItems.map((h) => {
          const itemKey = h.flowId || `orphan_${h.id}`;
          return [
            h.schId ? `${itemKey}_${h.schId}_${h.pos}` : `${itemKey}_${h.pos}`,
            h,
          ];
        }),
      );

      // Build maps for current account/category data
      const accountMap = new Map(accounts?.map((a) => [a.id, a]) ?? []);
      const categoryMap = new Map(categories?.map((c) => [c.id, c]) ?? []);

      // Replace history-derived events with optimistic events when we have both.
      // This preserves the original event structure (especially `id`) to prevent
      // chart re-layout when history confirms an optimistic resolution.
      processedEvents = processedEvents.map((event) => {
        // Key includes schId to distinguish between different schedules with same position
        const eventKeyWithSchId = event.schId
          ? `${event.item.id}_${event.schId}_${event.pos}`
          : null;
        const eventKeyWithoutSchId = `${event.item.id}_${event.pos}`;

        // Skip optimistic resolution if this event is being undone
        // Check both key formats for backward compatibility
        if (
          (eventKeyWithSchId &&
            optimisticallyUnresolved.has(eventKeyWithSchId)) ||
          optimisticallyUnresolved.has(eventKeyWithoutSchId)
        ) {
          return event;
        }

        // Try to find optimistic event using schId first, fall back to without
        const optimisticEvent = eventKeyWithSchId
          ? optimisticallyResolved.get(eventKeyWithSchId) ||
            optimisticallyResolved.get(eventKeyWithoutSchId)
          : optimisticallyResolved.get(eventKeyWithoutSchId);

        if (optimisticEvent) {
          // We have an optimistic event for this key
          // Try to find history using schId first, fall back to without
          const historyItem = eventKeyWithSchId
            ? historyByKey.get(eventKeyWithSchId) ||
              historyByKey.get(eventKeyWithoutSchId)
            : historyByKey.get(eventKeyWithoutSchId);

          // Use optimistic event structure but apply history data if available
          const currentAccount = accountMap.get(optimisticEvent.item.act);
          const currentCategory = categoryMap.get(optimisticEvent.item.cat);

          // Resolved → amount-field contract:
          //   amt    = history.bgtAmt ?? history.amt (budget reference)
          //   effAmt = history.amt (period-aggregation amount — already
          //            stored as actuals or budget per the resolve flow)
          //   remAmt = 0 (nothing left to project)
          //   actAmt = history.amt (actual balance impact)
          //   For resolved events, effAmt === actAmt by construction.
          return {
            ...optimisticEvent,
            amt: historyItem?.bgtAmt ?? historyItem?.amt ?? optimisticEvent.amt,
            effAmt: historyItem?.amt ?? optimisticEvent.effAmt,
            remAmt: 0,
            actAmt: historyItem?.amt ?? optimisticEvent.actAmt,
            // Use payOn from history if available, otherwise keep optimisticEvent.payOn
            // (ItemEventGenerator already coalesces change.payOn with schedule.dueOn)
            payOn: historyItem?.payOn
              ? DateUtils.toDateAtNoon(historyItem.payOn)
              : optimisticEvent.payOn,
            pdOn: historyItem?.pd ?? optimisticEvent.pdOn,
            sts: FlowEventStatus.Resolved,
            stsFormatted: 'Resolved',
            fromHistory: true,
            // Store the database UUID for HistoryViewModal
            historyId: historyItem?.id,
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
      // This happens when FlowEventState recalculates after SSE updates the flow's res array
      //
      // IMPORTANT: Build a fresh map of existing events AFTER the .map() transform above,
      // keyed by item.id_schId_pos. This handles race conditions where:
      // 1. A history-derived event exists with potentially different key or account data
      // 2. We need to either skip the optimistic event OR update the existing event's account
      const existingEventsByItemPos = new Map<
        string,
        { event: FlowEvent; index: number }
      >();
      processedEvents.forEach((event, index) => {
        // Key includes schId to distinguish between different schedules with same position
        const key = event.schId
          ? `${event.item.id}_${event.schId}_${event.pos}`
          : `${event.item.id}_${event.pos}`;
        existingEventsByItemPos.set(key, { event, index });
      });

      for (const [eventKey, optimisticEvent] of optimisticallyResolved) {
        // Skip if this event is being undone
        if (optimisticallyUnresolved.has(eventKey)) {
          continue;
        }

        // Use the optimistic event's actual item.id, schId, and pos for duplicate checking
        // This handles cases where the optimistic map key might differ from event data
        const itemPosKeyWithSchId = optimisticEvent.schId
          ? `${optimisticEvent.item.id}_${optimisticEvent.schId}_${optimisticEvent.pos}`
          : null;
        const itemPosKeyWithoutSchId = `${optimisticEvent.item.id}_${optimisticEvent.pos}`;
        // Try with schId first, fall back to without for backward compatibility
        const existing = itemPosKeyWithSchId
          ? existingEventsByItemPos.get(itemPosKeyWithSchId) ||
            existingEventsByItemPos.get(itemPosKeyWithoutSchId)
          : existingEventsByItemPos.get(itemPosKeyWithoutSchId);

        if (existing) {
          // Event already exists - check if it needs account data fixed
          // This handles the race condition where history-derived events have empty account IDs
          const existingAccountId = existing.event.item?.account?.id;
          const optimisticAccountId = optimisticEvent.item?.account?.id;

          if (!existingAccountId && optimisticAccountId) {
            // Existing event has missing account data - update it with optimistic data
            const currentAccount = accountMap.get(optimisticEvent.item.act);
            const currentCategory = categoryMap.get(optimisticEvent.item.cat);
            const historyItem = historyByKey.get(eventKey);

            processedEvents[existing.index] = {
              ...existing.event,
              // Preserve history data but fix account/category
              item: {
                ...existing.event.item,
                act: optimisticEvent.item.act,
                account: currentAccount ?? optimisticEvent.item.account,
                cat: optimisticEvent.item.cat,
                category: currentCategory ?? optimisticEvent.item.category,
              },
              // Also ensure history ID is set if available
              historyId: existing.event.historyId ?? historyItem?.id,
            };
          }
          continue; // Skip adding duplicate
        }

        // Event doesn't exist - add it back with resolved status and history data if available
        const currentAccount = accountMap.get(optimisticEvent.item.act);
        const currentCategory = categoryMap.get(optimisticEvent.item.cat);
        const historyItem = historyByKey.get(eventKey);

        // Resolved → same amount-field contract as the matched-event path
        // above: effAmt = actAmt = history.amt; remAmt = 0.
        const newEvent: FlowEvent = {
          ...optimisticEvent,
          amt: historyItem?.bgtAmt ?? historyItem?.amt ?? optimisticEvent.amt,
          effAmt: historyItem?.amt ?? optimisticEvent.effAmt,
          remAmt: 0,
          actAmt: historyItem?.amt ?? optimisticEvent.actAmt,
          // Use payOn from history if available, otherwise keep optimisticEvent.payOn
          // (ItemEventGenerator already coalesces change.payOn with schedule.dueOn)
          payOn: historyItem?.payOn
            ? DateUtils.toDateAtNoon(historyItem.payOn)
            : optimisticEvent.payOn,
          pdOn: historyItem?.pd ?? optimisticEvent.pdOn,
          sts: FlowEventStatus.Resolved,
          stsFormatted: 'Resolved',
          fromHistory: true,
          // Store the database UUID for HistoryViewModal
          historyId: historyItem?.id,
          item: {
            ...optimisticEvent.item,
            account: currentAccount ?? optimisticEvent.item.account,
            category: currentCategory ?? optimisticEvent.item.category,
          },
        };

        processedEvents.push(newEvent);
        // Use the correct key format with schId
        const newEventKey = itemPosKeyWithSchId || itemPosKeyWithoutSchId;
        existingEventsByItemPos.set(newEventKey, {
          event: newEvent,
          index: processedEvents.length - 1,
        });
      }
    }

    // Step 3: Add events from optimisticallyUnresolved (events being undone)
    // These are scheduled events to show while the undo is processing
    if (optimisticallyUnresolved.size > 0) {
      // Track which events are already in the processed list
      // Key includes schId to distinguish between different schedules with same position
      const existingEventKeys = new Set(
        processedEvents.map((e) =>
          e.schId
            ? `${e.item.id}_${e.schId}_${e.pos}`
            : `${e.item.id}_${e.pos}`,
        ),
      );

      // Build maps for current account/category data
      const accountMap = new Map(accounts?.map((a) => [a.id, a]) ?? []);
      const categoryMap = new Map(categories?.map((c) => [c.id, c]) ?? []);

      for (const [eventKey, undoEvent] of optimisticallyUnresolved) {
        // If the event already exists in processedEvents (from itemEvents), update its payOn
        // to match the undo event's payOn for sort stability during the transition
        // eventKey from the map already has the correct format (itemId_schId_pos or itemId_pos)
        // Also compute fallback key without schId for backward compatibility
        const fallbackKey = `${undoEvent.item.id}_${undoEvent.pos}`;
        const matchingKey = existingEventKeys.has(eventKey)
          ? eventKey
          : existingEventKeys.has(fallbackKey)
            ? fallbackKey
            : null;

        if (matchingKey) {
          const existingIndex = processedEvents.findIndex((e) => {
            const eKey = e.schId
              ? `${e.item.id}_${e.schId}_${e.pos}`
              : `${e.item.id}_${e.pos}`;
            return eKey === matchingKey;
          });
          if (existingIndex !== -1) {
            // Update payOn to match undo event for sort stability
            processedEvents[existingIndex] = {
              ...processedEvents[existingIndex],
              payOn: undoEvent.payOn,
            };
          }
          continue;
        }

        // Update account and category to current data
        const currentAccount = accountMap.get(undoEvent.item.act);
        const currentCategory = categoryMap.get(undoEvent.item.cat);

        processedEvents.push({
          ...undoEvent,
          item: {
            ...undoEvent.item,
            account: currentAccount ?? undoEvent.item.account,
            category: currentCategory ?? undoEvent.item.category,
          },
        });
      }
    }

    // Step 4: Sort by payOn date
    if (optimisticallyResolved.size > 0 || optimisticallyUnresolved.size > 0) {
      // Re-sort by payOn date with stable secondary key to ensure deterministic order
      // This prevents layout changes when events with same payOn are reordered
      processedEvents.sort((a, b) => {
        const dateCompare = a.payOn.getTime() - b.payOn.getTime();
        if (dateCompare !== 0) return dateCompare;
        // Secondary sort by itemId_pos for stability (event.id can change between sources)
        const aKey = `${a.item.id}_${a.pos}`;
        const bKey = `${b.item.id}_${b.pos}`;
        return aKey.localeCompare(bKey);
      });
    }

    // Re-add header events to maintain the original structure
    const newMergedEvents = [
      ...headerEvents,
      ...processedEvents,
    ] as GridFlowEvent[];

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

        const prevEvent = prev as FlowEvent;
        const currEvent = curr as FlowEvent;

        // Compare key properties that affect chart layout and display
        // These include both base properties and change-overridden properties
        if (
          prevEvent.id !== currEvent.id ||
          prevEvent.amt !== currEvent.amt ||
          // Derived amount fields rendered by charts. Usually move together
          // with amt/change.txs, but can change alone (e.g. item.rng toggled,
          // or a resolved event's history.amt while bgtAmt keeps amt stable).
          prevEvent.effAmt !== currEvent.effAmt ||
          prevEvent.remAmt !== currEvent.remAmt ||
          prevEvent.actAmt !== currEvent.actAmt ||
          prevEvent.txTotal !== currEvent.txTotal ||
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
          prevEvent.historyId !== currEvent.historyId || // DB UUID for HistoryViewModal
          // Compare change object - any change field could affect display
          prevEvent.change?.nm !== currEvent.change?.nm ||
          prevEvent.change?.des !== currEvent.change?.des ||
          prevEvent.change?.amt !== currEvent.change?.amt ||
          prevEvent.change?.sts !== currEvent.change?.sts ||
          prevEvent.change?.sort !== currEvent.change?.sort ||
          prevEvent.change?.cat !== currEvent.change?.cat ||
          prevEvent.change?.act !== currEvent.change?.act ||
          prevEvent.change?.payOn?.getTime() !==
            currEvent.change?.payOn?.getTime() ||
          prevEvent.change?.pdOn?.getTime() !==
            currEvent.change?.pdOn?.getTime() ||
          // Deep compare transactions (check length and content)
          prevEvent.change?.txs?.length !== currEvent.change?.txs?.length ||
          JSON.stringify(prevEvent.change?.txs) !==
            JSON.stringify(currEvent.change?.txs)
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
  }, [
    itemEvents,
    historyItems,
    shouldFetchHistory,
    accounts,
    categories,
    optimisticallyResolved,
    optimisticallyUnresolved,
    budgetTrackerService,
    yearsNeeded,
    startDate,
    endDate,
  ]);

  // Clean up stale optimistic undo entries when scheduled events appear in itemEvents
  // This runs after render to avoid modifying external state during useMemo
  useEffect(() => {
    if (!budgetTrackerService || optimisticallyUnresolved.size === 0) return;

    // Build set of event keys that exist in itemEvents (scheduled events from FlowEventCalculator)
    // Key includes schId to distinguish between different schedules with same position
    const itemEventKeys = new Set(
      itemEvents
        .filter((e): e is FlowEvent => !e.header)
        .map((e) =>
          e.schId
            ? `${e.item.id}_${e.schId}_${e.pos}`
            : `${e.item.id}_${e.pos}`,
        ),
    );

    // Clear any optimistic undo entries that now exist in itemEvents
    for (const eventKey of optimisticallyUnresolved.keys()) {
      if (itemEventKeys.has(eventKey)) {
        budgetTrackerService.clearOptimisticUndo(eventKey);
      }
    }
  }, [itemEvents, optimisticallyUnresolved, budgetTrackerService]);

  // Combine synchronous cache-miss detection with async loading state
  // isCacheMiss is computed during render (immediate), historyLoadingState is set by effect (delayed)
  const isLoadingYears = isCacheMiss || historyLoadingState.isLoading;
  const loadingYearsMessage = cacheMissMessage || historyLoadingState.message;

  return {
    events: mergedEvents,
    historyItems,
    // Never show loading spinner - history loads in background
    isLoadingHistory: false,
    error,

    // Year-based loading state
    historyLoadingState,

    // Convenience accessors - use synchronous cache-miss detection for immediate loading state
    isLoadingYears,
    loadingYearsMessage,
    loadingYearsError: historyLoadingState.error,
  };
}
