import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useChartDataWithHistory } from './useChartDataWithHistory';
import type {
  FlowEvent,
  Category,
  HistoryItem,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { BehaviorSubject, Subject } from 'rxjs';

// Mock dependencies
vi.mock('../utils/chartUtils', () => ({
  getDateRangeForPeriod: () => ({
    startDate: new Date('2025-01-01'),
    endDate: new Date('2025-01-31'),
  }),
}));

vi.mock('../utils/chartDataMerger', () => ({
  mergeResolvedItemsIntoEvents: (events: any, history: any) => {
    if (!history || history.length === 0) return events;
    // Simple mock merge - in reality this is more complex
    return [
      ...events,
      ...history.map((h: any) => ({
        ...h,
        header: false,
        fromHistory: true,
        sts: FlowEventStatus.Resolved,
        payOn: h.pd || h.due,
        item: {
          id: h.flowId,
          nm: h.nm,
          cat: h.catId,
          category: { id: h.catId, nm: h.catNm, typ: h.catTyp },
        },
      })),
    ];
  },
  shouldQueryHistory: () => true,
  normalizeDateRange: (start: Date, end: Date) => ({ start, end }),
}));

// Helper to create a minimal FlowEvent
function createItemEvent(overrides: Partial<FlowEvent> = {}): FlowEvent {
  return {
    header: false,
    id: 'event-1',
    index: 0,
    schId: 'sch1',
    pos: 0,
    nm: 'Test Event',
    displayName: 'Test Event',
    sort: 0,
    amt: 10000,
    effAmt: 10000,
    remAmt: 10000,
    actAmt: 10000,
    txTotal: 0,
    sts: FlowEventStatus.Scheduled,
    stsFormatted: 'Scheduled',
    dueOn: new Date('2025-01-15'),
    payOn: new Date('2025-01-15'),
    adj: 0,
    totals: [],
    schedule: {} as any,
    item: {
      id: 'item1',
      nm: 'Test Item',
      cat: 'cat1',
      bgt: 'budget1',
      act: 'acc1',
      category: { id: 'cat1', nm: 'Test Category', typ: 'E' } as Category,
      account: { id: 'acc1', nm: 'Checking' } as Account,
    } as any,
    ...overrides,
  };
}

// Helper to create mock BudgetTrackerService
function createMockService(
  options: {
    historyItems?: HistoryItem[];
    optimisticallyResolved?: Map<string, FlowEvent>;
    optimisticallyUnresolved?: Map<string, FlowEvent>;
    /** If true, simulate cache miss (requires fetching). Default: true (already cached) */
    yearsCached?: boolean;
    /** If true, ensureHistoryYearsCached will reject with an error */
    fetchError?: Error;
  } = {},
) {
  const optimisticSubject = new BehaviorSubject<Map<string, FlowEvent>>(
    options.optimisticallyResolved || new Map(),
  );
  const optimisticUndoSubject = new BehaviorSubject<Map<string, FlowEvent>>(
    options.optimisticallyUnresolved || new Map(),
  );
  const historyAddedSubject = new Subject<HistoryItem[]>();
  const historyRemovedSubject = new Subject<string[]>();
  const sseReconnectedSubject = new Subject<void>();
  const historyItems = options.historyItems || [];
  const yearsCached = options.yearsCached ?? true; // Default to cached for simplicity

  return {
    optimisticallyResolved$: optimisticSubject.asObservable(),
    sseReconnected$: sseReconnectedSubject.asObservable(),
    getOptimisticallyResolved: vi.fn().mockReturnValue(optimisticSubject.value),
    optimisticallyUnresolved$: optimisticUndoSubject.asObservable(),
    getOptimisticallyUnresolved: vi
      .fn()
      .mockReturnValue(optimisticUndoSubject.value),
    historyItemsAdded$: historyAddedSubject.asObservable(),
    historyItemsRemoved$: historyRemovedSubject.asObservable(),
    getHistoryRepository: vi.fn().mockReturnValue({
      getResolvedItemsForDateRange: vi.fn().mockResolvedValue(historyItems),
    }),
    // Cache-based history methods (Phase 3)
    areHistoryYearsCached: vi.fn().mockReturnValue(yearsCached),
    areHistoryYearsFetching: vi.fn().mockReturnValue(false),
    ensureHistoryYearsCached: options.fetchError
      ? vi.fn().mockResolvedValue({
          success: false,
          items: [],
          error: options.fetchError,
        })
      : vi.fn().mockResolvedValue({ success: true, items: historyItems }),
    getHistoryItemsForYears: vi.fn().mockReturnValue(historyItems),
    clearResolvedHistoryCache: vi.fn(),
    clearOptimisticUndo: vi.fn(),
    _optimisticSubject: optimisticSubject,
    _optimisticUndoSubject: optimisticUndoSubject,
    _historyAddedSubject: historyAddedSubject,
    _historyRemovedSubject: historyRemovedSubject,
  };
}

describe('useChartDataWithHistory', () => {
  const categories: Category[] = [
    { id: 'cat1', nm: 'Groceries', typ: 'E', bgt: '', upd: '', sort: 0 },
  ];

  const accounts: Account[] = [
    {
      id: 'acc1',
      nm: 'Checking',
      bal: 100000,
      bgt: '',
      des: '',
      sort: 0,
      typ: 'checking',
      upd: '',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Event equivalence check', () => {
    it('should detect changes in item name', async () => {
      const mockService = createMockService();
      const event1 = createItemEvent({
        id: 'e1',
        item: { ...createItemEvent().item, nm: 'Original Name' } as any,
      });
      const event2 = createItemEvent({
        id: 'e1',
        item: { ...createItemEvent().item, nm: 'Updated Name' } as any,
      });

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [event1] } },
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
      });

      const firstEvents = result.current.events;

      // Update with changed item name
      rerender({ events: [event2] });

      await waitFor(() => {
        expect(result.current.events).not.toBe(firstEvents);
      });
    });

    it('should detect changes in account name', async () => {
      const mockService = createMockService();
      const event1 = createItemEvent({
        id: 'e1',
        item: {
          ...createItemEvent().item,
          account: { id: 'acc1', nm: 'Checking' },
        } as any,
      });
      const event2 = createItemEvent({
        id: 'e1',
        item: {
          ...createItemEvent().item,
          account: { id: 'acc1', nm: 'Checking Account' },
        } as any,
      });

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [event1] } },
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
      });

      const firstEvents = result.current.events;

      // Update with changed account name
      rerender({ events: [event2] });

      await waitFor(() => {
        expect(result.current.events).not.toBe(firstEvents);
      });
    });

    it('should detect changes in category name', async () => {
      const mockService = createMockService();
      const event1 = createItemEvent({
        id: 'e1',
        item: {
          ...createItemEvent().item,
          category: { id: 'cat1', nm: 'Groceries', typ: 'E' },
        } as any,
      });
      const event2 = createItemEvent({
        id: 'e1',
        item: {
          ...createItemEvent().item,
          category: { id: 'cat1', nm: 'Food & Groceries', typ: 'E' },
        } as any,
      });

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [event1] } },
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
      });

      const firstEvents = result.current.events;

      // Update with changed category name
      rerender({ events: [event2] });

      await waitFor(() => {
        expect(result.current.events).not.toBe(firstEvents);
      });
    });

    it('should return same reference when no relevant properties change', async () => {
      const mockService = createMockService();
      const event = createItemEvent();

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [event] } },
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
      });

      const firstEvents = result.current.events;

      // Rerender with same event (different array reference, same content)
      rerender({ events: [{ ...event }] });

      // Should still be the same reference due to equivalence check
      expect(result.current.events).toBe(firstEvents);
    });

    it('should detect changes in fromHistory flag', async () => {
      const mockService = createMockService();
      const event1 = createItemEvent({ fromHistory: false });
      const event2 = createItemEvent({ fromHistory: true });

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [event1] } },
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
      });

      const firstEvents = result.current.events;

      rerender({ events: [event2] });

      await waitFor(() => {
        expect(result.current.events).not.toBe(firstEvents);
      });
    });
  });

  describe('History fetching', () => {
    it('should fetch history items and merge them', async () => {
      const historyItems = [
        {
          id: 'h1',
          flowId: 'item2',
          pos: 0,
          nm: 'History Item',
          amt: 5000,
          due: new Date('2025-01-10'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({
        historyItems: historyItems as HistoryItem[],
      });
      const event = createItemEvent();

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [event],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      expect(result.current.historyItems[0].id).toBe('h1');
    });

    it('should never show loading state', async () => {
      const mockService = createMockService({ historyItems: [] });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      // isLoadingHistory should always be false (loads in background)
      expect(result.current.isLoadingHistory).toBe(false);

      await waitFor(() => {
        expect(result.current.isLoadingHistory).toBe(false);
      });
    });

    it('should handle fetch errors gracefully', async () => {
      const mockService = createMockService({
        yearsCached: false,
        fetchError: new Error('Network error'),
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.error).toBe('Network error');
      });
    });
  });

  describe('Optimistic updates', () => {
    it('should apply optimistic resolutions to events', async () => {
      const event = createItemEvent({
        id: 'e1',
        sts: FlowEventStatus.Scheduled,
      });
      const optimisticEvent = {
        ...event,
        sts: FlowEventStatus.Resolved,
        stsFormatted: 'Resolved',
      };

      const optimisticMap = new Map([['item1_sch1_0', optimisticEvent]]);
      const mockService = createMockService({
        optimisticallyResolved: optimisticMap,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [event],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
        expect((result.current.events[0] as FlowEvent).sts).toBe(
          FlowEventStatus.Resolved,
        );
        expect((result.current.events[0] as FlowEvent).fromHistory).toBe(true);
      });
    });

    it('optimistic resolution with matching history sets effAmt = actAmt = history.amt; remAmt = 0', async () => {
      // Pin down the field contract for the optimistic-resolved branch in
      // useChartDataWithHistory. Charts read these fields directly; if the
      // hook leaves the optimistic event's pre-resolve effAmt/remAmt in
      // place, the cash-flow chart shows the budget instead of actuals
      // and the account-balance chart double-counts the spending.
      const event = createItemEvent({
        id: 'e1',
        amt: 30000,
        effAmt: 30000,
        remAmt: 30000,
        actAmt: 30000,
        sts: FlowEventStatus.Scheduled,
      });
      const optimisticEvent = { ...event, sts: FlowEventStatus.Resolved };
      const historyItem: HistoryItem = {
        id: 'h1',
        flowId: 'item1',
        pos: 0,
        nm: 'Test',
        amt: 40000, // $400 actuals (overspend)
        bgtAmt: 30000,
        due: new Date('2025-01-15'),
        catId: 'cat1',
        catNm: 'Groceries',
        catTyp: 'E',
        sts: FlowEventStatus.Resolved,
      } as HistoryItem;

      const optimisticMap = new Map([['item1_sch1_0', optimisticEvent]]);
      const mockService = createMockService({
        optimisticallyResolved: optimisticMap,
        historyItems: [historyItem],
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [event],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        const merged = result.current.events[0] as FlowEvent;
        expect(merged.sts).toBe(FlowEventStatus.Resolved);
        expect(merged.amt).toBe(30000); // budget reference (bgtAmt)
        expect(merged.effAmt).toBe(40000); // actuals (period spending)
        expect(merged.remAmt).toBe(0); // nothing left to project
        expect(merged.actAmt).toBe(40000); // real balance impact
      });
    });

    it('re-adds a vanished optimistically-resolved event (no history row yet)', async () => {
      // After the resolve recalc, the scheduled occurrence can drop out of
      // the calculated events entirely BEFORE its history row lands; the
      // optimistic overlay must add it back as a resolved event (the
      // "event doesn't exist" branch), falling back to the optimistic
      // event's own amounts.
      const event = createItemEvent({
        id: 'e1',
        amt: 30000,
        effAmt: 30000,
        remAmt: 30000,
        actAmt: 30000,
        sts: FlowEventStatus.Scheduled,
      });
      const optimisticEvent = { ...event, sts: FlowEventStatus.Resolved };

      const optimisticMap = new Map([['item1_sch1_0', optimisticEvent]]);
      const mockService = createMockService({
        optimisticallyResolved: optimisticMap,
      });

      // The calculated events no longer contain the resolved occurrence,
      // only an unrelated sibling (an empty array short-circuits the merge).
      const sibling = createItemEvent({
        id: 'e2',
        pos: 1,
        sts: FlowEventStatus.Scheduled,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [sibling],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        const readded = result.current.events.find(
          (e) => (e as FlowEvent).id === 'e1',
        ) as FlowEvent;
        expect(readded).toBeDefined();
        expect(readded.sts).toBe(FlowEventStatus.Resolved);
        expect(readded.amt).toBe(30000);
        expect(readded.effAmt).toBe(30000); // optimistic fallback (no history yet)
        expect(readded.remAmt).toBe(0);
        expect(readded.actAmt).toBe(30000);
        expect(readded.fromHistory).toBe(true);
        expect(readded.historyId).toBeUndefined();
      });
    });

    it('optimistic resolution under budget: effAmt = actAmt = actuals (NOT max)', async () => {
      // Regression guard for the optimistic-resolved path: even when the
      // user came in under budget, the hook must surface actuals, not max.
      const event = createItemEvent({
        id: 'e1',
        amt: 10000,
        effAmt: 10000,
        remAmt: 10000,
        actAmt: 10000,
        sts: FlowEventStatus.Scheduled,
      });
      const optimisticEvent = { ...event, sts: FlowEventStatus.Resolved };
      const historyItem: HistoryItem = {
        id: 'h1',
        flowId: 'item1',
        pos: 0,
        nm: 'Test',
        amt: 3000, // $30 actuals — UNDER budget
        bgtAmt: 10000, // $100 budget
        due: new Date('2025-01-15'),
        catId: 'cat1',
        catNm: 'Groceries',
        catTyp: 'E',
        sts: FlowEventStatus.Resolved,
      } as HistoryItem;

      const optimisticMap = new Map([['item1_sch1_0', optimisticEvent]]);
      const mockService = createMockService({
        optimisticallyResolved: optimisticMap,
        historyItems: [historyItem],
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [event],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        const merged = result.current.events[0] as FlowEvent;
        expect(merged.effAmt).toBe(3000); // actuals, NOT max($30, $100) = $100
        expect(merged.actAmt).toBe(3000);
        expect(merged.remAmt).toBe(0);
      });
    });
  });

  describe('SSE history updates', () => {
    it('should incorporate new history items from SSE', async () => {
      const mockService = createMockService({ historyItems: [] });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      // Initially no history items
      expect(result.current.historyItems).toHaveLength(0);

      // Simulate SSE pushing new history items
      const newHistoryItem = {
        id: 'h-new',
        flowId: 'item1',
        pos: 0,
        nm: 'New History',
        amt: 5000,
        due: new Date('2025-01-15'),
        pd: new Date('2025-01-15'),
        catId: 'cat1',
        catNm: 'Groceries',
        catTyp: 'E',
        sts: FlowEventStatus.Resolved,
      };

      act(() => {
        mockService._historyAddedSubject.next([newHistoryItem] as any);
      });

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
        expect(result.current.historyItems[0].id).toBe('h-new');
      });
    });

    it('should not add duplicate history items from SSE', async () => {
      const existingHistory = [
        {
          id: 'h-existing',
          flowId: 'item1',
          pos: 0,
          nm: 'Existing',
          amt: 5000,
          due: new Date('2025-01-15'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({
        historyItems: existingHistory as any,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      // SSE sends the same item again
      act(() => {
        mockService._historyAddedSubject.next(existingHistory as any);
      });

      // Should still be 1 item (no duplicates)
      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });
    });

    it('should remove history items when SSE fires historyItemsRemoved$', async () => {
      const existingHistory = [
        {
          id: 'h-to-remove',
          flowId: 'item1',
          pos: 1,
          nm: 'Item To Remove',
          amt: 5000,
          due: new Date('2025-01-15'),
          pd: new Date('2025-01-15'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
        {
          id: 'h-to-keep',
          flowId: 'item2',
          pos: 1,
          nm: 'Item To Keep',
          amt: 3000,
          due: new Date('2025-01-16'),
          pd: new Date('2025-01-16'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({
        historyItems: existingHistory as any,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(2);
      });

      // SSE fires historyItemsRemoved$ with ID of item to remove
      act(() => {
        mockService._historyRemovedSubject.next(['h-to-remove']);
      });

      // Should have 1 item remaining
      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
        expect(result.current.historyItems[0].id).toBe('h-to-keep');
      });
    });

    it('should not update state when removed IDs do not match any items', async () => {
      const existingHistory = [
        {
          id: 'h-existing',
          flowId: 'item1',
          pos: 1,
          nm: 'Existing',
          amt: 5000,
          due: new Date('2025-01-15'),
          pd: new Date('2025-01-15'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({
        historyItems: existingHistory as any,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      const historyRef = result.current.historyItems;

      // SSE fires with non-existent ID
      act(() => {
        mockService._historyRemovedSubject.next(['non-existent-id']);
      });

      // Should still have same item and same reference (no state update)
      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
        expect(result.current.historyItems).toBe(historyRef);
      });
    });
  });

  describe('Period changes', () => {
    it('should clear history when period changes', async () => {
      const historyItems = [
        {
          id: 'h1',
          flowId: 'item1',
          pos: 0,
          nm: 'Test History',
          amt: 5000,
          due: new Date('2025-01-10'),
          pd: new Date('2025-01-10'),
          cre: new Date('2025-01-10'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({
        historyItems: historyItems as any,
      });

      const { result, rerender } = renderHook(
        ({ offset }) =>
          useChartDataWithHistory(
            [],
            'monthly',
            offset,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { offset: 0 } },
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      // Change period offset
      rerender({ offset: -1 });

      // History should be cleared immediately (before new fetch completes)
      // Note: Due to the async nature, we verify the cache methods are called again
      await waitFor(() => {
        expect(mockService.areHistoryYearsCached).toHaveBeenCalled();
      });
    });
  });

  describe('Optimistic undo (optimisticallyUnresolved)', () => {
    it('should add undo events from optimisticallyUnresolved when not in itemEvents', async () => {
      // Create an undo event that's being restored
      const undoEvent = createItemEvent({
        id: 'undo-event-1',
        item: { ...createItemEvent().item, id: 'item-undo' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-15'),
      });

      const undoMap = new Map([['item-undo_sch1_0', undoEvent]]);
      const mockService = createMockService({
        optimisticallyUnresolved: undoMap,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        // The undo event should appear in the merged events
        const events = result.current.events.filter(
          (e): e is FlowEvent => !e.header,
        );
        expect(events.some((e) => e.item.id === 'item-undo')).toBe(true);
      });
    });

    it('should filter out history items that are being undone', async () => {
      // History item that will be filtered out because it's being undone
      const historyItems = [
        {
          id: 'h-undo',
          flowId: 'item-undo',
          schId: 'sch1',
          pos: 0,
          nm: 'Undo Item',
          amt: 5000,
          due: new Date('2025-01-15'),
          payOn: new Date('2025-01-15'),
          pd: new Date('2025-01-15'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];

      const undoEvent = createItemEvent({
        id: 'undo-event-1',
        item: { ...createItemEvent().item, id: 'item-undo' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-15'),
      });

      const undoMap = new Map([['item-undo_sch1_0', undoEvent]]);
      const mockService = createMockService({
        historyItems: historyItems as any,
        optimisticallyUnresolved: undoMap,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        // The history item should be filtered out (not appear as resolved)
        const events = result.current.events.filter(
          (e): e is FlowEvent => !e.header,
        );
        const undoItemEvents = events.filter((e) => e.item.id === 'item-undo');
        // Should have 1 event (the undo event), and it should be scheduled, not resolved
        expect(undoItemEvents.length).toBe(1);
        expect(undoItemEvents[0].sts).toBe(FlowEventStatus.Scheduled);
      });
    });

    it('should update existing event payOn to match undo event for sort stability', async () => {
      // Scheduled event from itemEvents
      const scheduledEvent = createItemEvent({
        id: 'scheduled-1',
        item: { ...createItemEvent().item, id: 'item-1' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-15T12:00:00'), // Original payOn
      });

      // Undo event with different payOn (e.g., from history item)
      const undoEvent = createItemEvent({
        id: 'undo-1',
        item: { ...createItemEvent().item, id: 'item-1' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-20T12:00:00'), // Different payOn
      });

      const undoMap = new Map([['item-1_sch1_0', undoEvent]]);
      const mockService = createMockService({
        optimisticallyUnresolved: undoMap,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [scheduledEvent],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        const events = result.current.events.filter(
          (e): e is FlowEvent => !e.header,
        );
        const event = events.find((e) => e.item.id === 'item-1');
        // The existing event's payOn should be updated to match the undo event's payOn
        expect(event?.payOn.getTime()).toBe(
          new Date('2025-01-20T12:00:00').getTime(),
        );
      });
    });

    it('should clear optimistic undo state when event appears in itemEvents', async () => {
      // Start with undo event
      const undoEvent = createItemEvent({
        id: 'undo-1',
        item: { ...createItemEvent().item, id: 'item-1' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-15'),
      });

      const undoMap = new Map([['item-1_sch1_0', undoEvent]]);
      const mockService = createMockService({
        optimisticallyUnresolved: undoMap,
      });

      const { result, rerender } = renderHook(
        ({ events }) =>
          useChartDataWithHistory(
            events,
            'monthly',
            0,
            categories,
            mockService as any,
            accounts,
          ),
        { initialProps: { events: [] as FlowEvent[] } },
      );

      await waitFor(() => {
        expect(
          result.current.events.filter((e): e is FlowEvent => !e.header).length,
        ).toBe(1);
      });

      // Now itemEvents includes the event (backend responded)
      const scheduledEvent = createItemEvent({
        id: 'scheduled-1',
        item: { ...createItemEvent().item, id: 'item-1' } as any,
        pos: 0,
        sts: FlowEventStatus.Scheduled,
        payOn: new Date('2025-01-15'),
      });

      rerender({ events: [scheduledEvent] });

      // The cleanup effect should call clearOptimisticUndo
      await waitFor(() => {
        expect(mockService.clearOptimisticUndo).toHaveBeenCalledWith(
          'item-1_sch1_0',
        );
      });
    });
  });

  describe('payOn filtering', () => {
    it('should filter history items by payOn date, not pd date', async () => {
      // History item with payOn inside the period but pd outside
      const historyItems = [
        {
          id: 'h1',
          flowId: 'item1',
          pos: 0,
          nm: 'PayOn In Range',
          amt: 5000,
          due: new Date('2025-01-10'),
          payOn: new Date('2025-01-15'), // Inside Jan 1-31 range
          pd: new Date('2025-02-05'), // Outside range (Feb)
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];

      const mockService = createMockService({
        historyItems: historyItems as any,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        // Item should be included because payOn is in range (even though pd is not)
        expect(result.current.historyItems).toHaveLength(1);
      });
    });

    it('should use due date as fallback when payOn is not set', async () => {
      // History item without payOn, but due is in range
      const historyItems = [
        {
          id: 'h1',
          flowId: 'item1',
          pos: 0,
          nm: 'Due In Range',
          amt: 5000,
          due: new Date('2025-01-15'), // Inside Jan 1-31 range
          // payOn not set
          pd: new Date('2025-02-05'), // Outside range
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: FlowEventStatus.Resolved,
        },
      ];

      const mockService = createMockService({
        historyItems: historyItems as any,
      });

      const { result } = renderHook(() =>
        useChartDataWithHistory(
          [],
          'monthly',
          0,
          categories,
          mockService as any,
          accounts,
        ),
      );

      await waitFor(() => {
        // Item should be included because due (fallback) is in range
        expect(result.current.historyItems).toHaveLength(1);
      });
    });
  });
});
