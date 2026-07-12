import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useHistoryDateRange } from './useHistoryDateRange';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';
import { BehaviorSubject } from 'rxjs';
import { DateUtils } from '@my-eb-app/shared';

// Helper to create a mock budget
function createMockBudget(id: string) {
  return { id, nm: 'Test Budget' };
}

// Helper to create a mock BudgetTrackerService
function createMockService(
  options: {
    budgetId?: string;
    dateRange?: { earliestDate: Date | null; latestDate: Date | null };
    fetchError?: Error;
  } = {},
) {
  const budgetSubject = new BehaviorSubject(
    options.budgetId ? createMockBudget(options.budgetId) : null,
  );

  const defaultDateRange = options.dateRange ?? {
    earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
    latestDate: DateUtils.toDateAtNoon('2025-01-15'),
  };

  return {
    selectedBudget$: budgetSubject.asObservable(),
    getHistoryDateRange: options.fetchError
      ? vi.fn().mockRejectedValue(options.fetchError)
      : vi.fn().mockResolvedValue(defaultDateRange),
    _budgetSubject: budgetSubject,
  };
}

// Helper to create a mock history item
function createHistoryItem(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: 'hist-1',
    flowId: 'item-1',
    schId: 'sch-1',
    pos: 1,
    due: DateUtils.toDateAtNoon('2025-01-10'),
    payOn: DateUtils.toDateAtNoon('2025-01-10'),
    pd: DateUtils.toDateAtNoon('2025-01-10'),
    dt: DateUtils.toDateAtNoon('2025-01-10'),
    sts: 'R' as const,
    amt: 5000,
    catId: 'cat-1',
    catNm: 'Test Category',
    catTyp: 'E',
    actId: 'acc-1',
    actNm: 'Checking',
    nm: 'Test Item',
    upd: new Date().toISOString(),
    ...overrides,
  };
}

describe('useHistoryDateRange', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetching date range', () => {
    it('should fetch date range when budget is selected', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-03-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      await waitFor(() => {
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-03-01'),
        );
      });

      expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(1);
    });

    it('should return undefined while loading', () => {
      const mockService = createMockService({ budgetId: 'budget-1' });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      // Initially undefined while loading
      expect(result.current.earliestHistoryDate).toBeUndefined();
    });

    it('should refetch when budget changes', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-03-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      await waitFor(() => {
        expect(result.current.earliestHistoryDate).toBeDefined();
      });

      expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(1);

      // Change budget
      act(() => {
        mockService._budgetSubject.next(createMockBudget('budget-2'));
      });

      await waitFor(() => {
        expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(2);
      });
    });

    it('should ignore stale responses when budget changes rapidly (race condition)', async () => {
      // Create a mock where the first call takes longer than the second
      let resolveFirst: (value: any) => void;
      let resolveSecond: (value: any) => void;

      const firstPromise = new Promise((resolve) => {
        resolveFirst = resolve;
      });
      const secondPromise = new Promise((resolve) => {
        resolveSecond = resolve;
      });

      const budgetSubject = new BehaviorSubject(createMockBudget('budget-1'));
      let callCount = 0;

      const mockService = {
        selectedBudget$: budgetSubject.asObservable(),
        getHistoryDateRange: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) return firstPromise;
          return secondPromise;
        }),
        _budgetSubject: budgetSubject,
      };

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      // Wait for first fetch to start
      await waitFor(() => {
        expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(1);
      });

      // Rapidly switch to budget-2 (before first fetch completes)
      act(() => {
        budgetSubject.next(createMockBudget('budget-2'));
      });

      // Wait for second fetch to start
      await waitFor(() => {
        expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(2);
      });

      // Resolve the SECOND request first (budget-2)
      act(() => {
        resolveSecond!({
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        });
      });

      await waitFor(() => {
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-06-01'),
        );
      });

      // Now resolve the FIRST request (budget-1, which is stale)
      act(() => {
        resolveFirst!({
          earliestDate: DateUtils.toDateAtNoon('2023-01-01'), // Different date!
          latestDate: DateUtils.toDateAtNoon('2024-12-31'),
        });
      });

      // Give time for any state updates
      await new Promise((r) => setTimeout(r, 50));

      // The stale response should be ignored - date should still be from budget-2
      expect(result.current.earliestHistoryDate).toEqual(
        DateUtils.toDateAtNoon('2024-06-01'),
      );
    });

    it('should not refetch when budget ID stays the same', async () => {
      const mockService = createMockService({ budgetId: 'budget-1' });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      await waitFor(() => {
        expect(result.current.earliestHistoryDate).toBeDefined();
      });

      expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(1);

      // Emit same budget again
      act(() => {
        mockService._budgetSubject.next(createMockBudget('budget-1'));
      });

      // Should not refetch
      expect(mockService.getHistoryDateRange).toHaveBeenCalledTimes(1);
    });

    it('should handle fetch errors gracefully', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        fetchError: new Error('Network error'),
      });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      await waitFor(() => {
        expect(result.current.error).toBe('Network error');
      });

      // Should return null dates on error
      expect(result.current.earliestHistoryDate).toBeNull();
    });

    it('should return null when no budget is selected', () => {
      const mockService = createMockService({ budgetId: undefined });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any),
      );

      expect(result.current.earliestHistoryDate).toBeUndefined();
      expect(mockService.getHistoryDateRange).not.toHaveBeenCalled();
    });
  });

  describe('updating from historyItems', () => {
    it('should update earliest date when historyItems has earlier date', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      // History item with earlier date than API returned
      const historyItems: HistoryItem[] = [
        createHistoryItem({
          payOn: DateUtils.toDateAtNoon('2024-03-15'), // Earlier than June 1
        }),
      ];

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any, historyItems),
      );

      await waitFor(() => {
        // Should update to March 15 (earlier than June 1)
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-03-15'),
        );
      });
    });

    it('should not update when historyItems dates are later than cached', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-03-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      // History item with later date than API returned
      const historyItems: HistoryItem[] = [
        createHistoryItem({
          payOn: DateUtils.toDateAtNoon('2024-06-15'), // Later than March 1
        }),
      ];

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any, historyItems),
      );

      await waitFor(() => {
        // Should stay at March 1 (earlier than June 15)
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-03-01'),
        );
      });
    });

    it('should use due date when payOn is not available', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      // History item with only due date (no payOn)
      const historyItems: HistoryItem[] = [
        createHistoryItem({
          payOn: undefined as any,
          due: DateUtils.toDateAtNoon('2024-02-01'), // Earlier than June 1
        }),
      ];

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any, historyItems),
      );

      await waitFor(() => {
        // Should update to February 1 (using due date)
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-02-01'),
        );
      });
    });

    it('should find earliest among multiple history items', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      // Multiple history items with different dates
      const historyItems: HistoryItem[] = [
        createHistoryItem({
          id: 'hist-1',
          payOn: DateUtils.toDateAtNoon('2024-05-15'),
        }),
        createHistoryItem({
          id: 'hist-2',
          payOn: DateUtils.toDateAtNoon('2024-02-01'), // Earliest
        }),
        createHistoryItem({
          id: 'hist-3',
          payOn: DateUtils.toDateAtNoon('2024-04-20'),
        }),
      ];

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any, historyItems),
      );

      await waitFor(() => {
        // Should update to February 1 (earliest of the three)
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-02-01'),
        );
      });
    });

    it('should update when historyItems changes to include earlier date', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      // Start with no history items
      const { result, rerender } = renderHook(
        ({ items }) => useHistoryDateRange(mockService as any, items),
        { initialProps: { items: [] as HistoryItem[] } },
      );

      await waitFor(() => {
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-06-01'),
        );
      });

      // Add history item with earlier date
      const newHistoryItems: HistoryItem[] = [
        createHistoryItem({
          payOn: DateUtils.toDateAtNoon('2024-03-15'),
        }),
      ];

      rerender({ items: newHistoryItems });

      await waitFor(() => {
        // Should update to March 15
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-03-15'),
        );
      });
    });

    it('should handle empty historyItems array', async () => {
      const mockService = createMockService({
        budgetId: 'budget-1',
        dateRange: {
          earliestDate: DateUtils.toDateAtNoon('2024-06-01'),
          latestDate: DateUtils.toDateAtNoon('2025-01-15'),
        },
      });

      const { result } = renderHook(() =>
        useHistoryDateRange(mockService as any, []),
      );

      await waitFor(() => {
        // Should use API date (no local updates)
        expect(result.current.earliestHistoryDate).toEqual(
          DateUtils.toDateAtNoon('2024-06-01'),
        );
      });
    });
  });
});
