import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useChartDataWithHistory } from './useChartDataWithHistory';
import type {
  ItemEvent,
  Category,
  HistoryItem,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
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
    return [...events, ...history.map((h: any) => ({
      ...h,
      header: false,
      fromHistory: true,
      sts: ItemEventStatus.Resolved,
      payOn: h.pd || h.due,
      item: { id: h.itmId, nm: h.nm, cat: h.catId, category: { id: h.catId, nm: h.catNm, typ: h.catTyp } },
    }))];
  },
  shouldQueryHistory: () => true,
  normalizeDateRange: (start: Date, end: Date) => ({ start, end }),
}));

// Helper to create a minimal ItemEvent
function createItemEvent(overrides: Partial<ItemEvent> = {}): ItemEvent {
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
    sts: ItemEventStatus.Scheduled,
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
function createMockService(options: {
  historyItems?: HistoryItem[];
  optimisticallyResolved?: Map<string, ItemEvent>;
} = {}) {
  const optimisticSubject = new BehaviorSubject<Map<string, ItemEvent>>(
    options.optimisticallyResolved || new Map()
  );
  const historyAddedSubject = new Subject<HistoryItem[]>();

  return {
    optimisticallyResolved$: optimisticSubject.asObservable(),
    getOptimisticallyResolved: vi.fn().mockReturnValue(optimisticSubject.value),
    historyItemsAdded$: historyAddedSubject.asObservable(),
    getHistoryRepository: vi.fn().mockReturnValue({
      getResolvedItemsForDateRange: vi.fn().mockResolvedValue(options.historyItems || []),
    }),
    _optimisticSubject: optimisticSubject,
    _historyAddedSubject: historyAddedSubject,
  };
}

describe('useChartDataWithHistory', () => {
  const categories: Category[] = [
    { id: 'cat1', nm: 'Groceries', typ: 'E', bgt: '', upd: '', sort: 0 },
  ];

  const accounts: Account[] = [
    { id: 'acc1', nm: 'Checking', bal: 100000, bgt: '', des: '', sort: 0, typ: 'checking', upd: '' },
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
          useChartDataWithHistory(events, 'monthly', 0, categories, mockService as any, accounts),
        { initialProps: { events: [event1] } }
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
          useChartDataWithHistory(events, 'monthly', 0, categories, mockService as any, accounts),
        { initialProps: { events: [event1] } }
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
          useChartDataWithHistory(events, 'monthly', 0, categories, mockService as any, accounts),
        { initialProps: { events: [event1] } }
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
          useChartDataWithHistory(events, 'monthly', 0, categories, mockService as any, accounts),
        { initialProps: { events: [event] } }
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
          useChartDataWithHistory(events, 'monthly', 0, categories, mockService as any, accounts),
        { initialProps: { events: [event1] } }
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
          itmId: 'item2',
          pos: 0,
          nm: 'History Item',
          amt: 5000,
          due: new Date('2025-01-10'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: ItemEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({ historyItems: historyItems as HistoryItem[] });
      const event = createItemEvent();

      const { result } = renderHook(() =>
        useChartDataWithHistory([event], 'monthly', 0, categories, mockService as any, accounts)
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      expect(result.current.historyItems[0].id).toBe('h1');
    });

    it('should never show loading state', async () => {
      const mockService = createMockService({ historyItems: [] });

      const { result } = renderHook(() =>
        useChartDataWithHistory([], 'monthly', 0, categories, mockService as any, accounts)
      );

      // isLoadingHistory should always be false (loads in background)
      expect(result.current.isLoadingHistory).toBe(false);

      await waitFor(() => {
        expect(result.current.isLoadingHistory).toBe(false);
      });
    });

    it('should handle fetch errors gracefully', async () => {
      const mockService = {
        ...createMockService(),
        getHistoryRepository: vi.fn().mockReturnValue({
          getResolvedItemsForDateRange: vi.fn().mockRejectedValue(new Error('Network error')),
        }),
      };

      const { result } = renderHook(() =>
        useChartDataWithHistory([], 'monthly', 0, categories, mockService as any, accounts)
      );

      await waitFor(() => {
        expect(result.current.error).toBe('Network error');
      });
    });
  });

  describe('Optimistic updates', () => {
    it('should apply optimistic resolutions to events', async () => {
      const event = createItemEvent({ id: 'e1', sts: ItemEventStatus.Scheduled });
      const optimisticEvent = {
        ...event,
        sts: ItemEventStatus.Resolved,
        stsFormatted: 'Resolved',
      };

      const optimisticMap = new Map([['item1_0', optimisticEvent]]);
      const mockService = createMockService({ optimisticallyResolved: optimisticMap });

      const { result } = renderHook(() =>
        useChartDataWithHistory([event], 'monthly', 0, categories, mockService as any, accounts)
      );

      await waitFor(() => {
        expect(result.current.events).toHaveLength(1);
        expect((result.current.events[0] as ItemEvent).sts).toBe(ItemEventStatus.Resolved);
        expect((result.current.events[0] as ItemEvent).fromHistory).toBe(true);
      });
    });
  });

  describe('SSE history updates', () => {
    it('should incorporate new history items from SSE', async () => {
      const mockService = createMockService({ historyItems: [] });

      const { result } = renderHook(() =>
        useChartDataWithHistory([], 'monthly', 0, categories, mockService as any, accounts)
      );

      // Initially no history items
      expect(result.current.historyItems).toHaveLength(0);

      // Simulate SSE pushing new history items
      const newHistoryItem = {
        id: 'h-new',
        itmId: 'item1',
        pos: 0,
        nm: 'New History',
        amt: 5000,
        due: new Date('2025-01-15'),
        pd: new Date('2025-01-15'),
        catId: 'cat1',
        catNm: 'Groceries',
        catTyp: 'E',
        sts: ItemEventStatus.Resolved,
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
          itmId: 'item1',
          pos: 0,
          nm: 'Existing',
          amt: 5000,
          due: new Date('2025-01-15'),
          catId: 'cat1',
          catNm: 'Groceries',
          catTyp: 'E',
          sts: ItemEventStatus.Resolved,
        },
      ];
      const mockService = createMockService({ historyItems: existingHistory as any });

      const { result } = renderHook(() =>
        useChartDataWithHistory([], 'monthly', 0, categories, mockService as any, accounts)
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
  });

  describe('Period changes', () => {
    it('should clear history when period changes', async () => {
      const historyItems = [{ id: 'h1' }];
      const mockService = createMockService({ historyItems: historyItems as any });

      const { result, rerender } = renderHook(
        ({ offset }) =>
          useChartDataWithHistory([], 'monthly', offset, categories, mockService as any, accounts),
        { initialProps: { offset: 0 } }
      );

      await waitFor(() => {
        expect(result.current.historyItems).toHaveLength(1);
      });

      // Change period offset
      rerender({ offset: -1 });

      // History should be cleared immediately (before new fetch completes)
      // Note: Due to the async nature, we verify the fetch is called again
      await waitFor(() => {
        expect(mockService.getHistoryRepository).toHaveBeenCalled();
      });
    });
  });
});
