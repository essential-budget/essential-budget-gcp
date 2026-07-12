import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from 'vitest';
import {
  ResolvedHistoryCache,
  type HistoryYearFetcher,
} from './ResolvedHistoryCache';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

// Suppress console output during tests (the cache logs errors which is expected behavior)
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

// Helper to create a minimal history item
function createHistoryItem(overrides: Partial<HistoryItem> = {}): HistoryItem {
  return {
    id: `hist-${Math.random().toString(36).slice(2)}`,
    flowId: 'item-1',
    pos: 1,
    nm: 'Test Item',
    amt: 10000,
    due: new Date('2025-06-15'),
    pd: new Date('2025-06-15'),
    cre: new Date('2025-06-15T12:00:00.000Z'), // created_at determines year
    catId: 'cat-1',
    catNm: 'Test Category',
    catTyp: 'E',
    actId: 'acc-1',
    actNm: 'Test Account',
    sts: 'R',
    ...overrides,
  } as HistoryItem;
}

describe('ResolvedHistoryCache', () => {
  let cache: ResolvedHistoryCache;
  let mockFetcher: Mock<HistoryYearFetcher>;

  beforeEach(() => {
    // Suppress console output - the cache logs errors which is expected behavior we're testing
    console.error = vi.fn();
    console.warn = vi.fn();
    mockFetcher = vi.fn<HistoryYearFetcher>();
    cache = new ResolvedHistoryCache(mockFetcher);
  });

  afterEach(() => {
    // Restore console methods
    console.error = originalConsoleError;
    console.warn = originalConsoleWarn;
  });

  describe('Budget Context Management', () => {
    it('should set budget context', () => {
      cache.setBudgetContext('budget-1');
      expect(cache.getCurrentBudgetId()).toBe('budget-1');
    });

    it('should clear cache when budget context changes', async () => {
      const items2025 = [createHistoryItem({ cre: new Date('2025-06-15') })];
      mockFetcher.mockResolvedValueOnce(items2025);

      cache.setBudgetContext('budget-1');
      await cache.ensureYearCached(2025);
      expect(cache.isYearCached(2025)).toBe(true);

      // Switch budget - cache should be cleared
      cache.setBudgetContext('budget-2');
      expect(cache.isYearCached(2025)).toBe(false);
      expect(cache.getCurrentBudgetId()).toBe('budget-2');
    });

    it('should not clear cache when setting same budget context', async () => {
      const items2025 = [createHistoryItem({ cre: new Date('2025-06-15') })];
      mockFetcher.mockResolvedValueOnce(items2025);

      cache.setBudgetContext('budget-1');
      await cache.ensureYearCached(2025);
      expect(cache.isYearCached(2025)).toBe(true);

      // Set same budget - cache should remain
      cache.setBudgetContext('budget-1');
      expect(cache.isYearCached(2025)).toBe(true);
    });

    it('should clear budget context and cache', async () => {
      const items2025 = [createHistoryItem({ cre: new Date('2025-06-15') })];
      mockFetcher.mockResolvedValueOnce(items2025);

      cache.setBudgetContext('budget-1');
      await cache.ensureYearCached(2025);

      cache.clearBudgetContext();
      expect(cache.getCurrentBudgetId()).toBeNull();
      expect(cache.isYearCached(2025)).toBe(false);
    });
  });

  describe('Cache Query Methods', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should report year as not cached initially', () => {
      expect(cache.isYearCached(2025)).toBe(false);
    });

    it('should report year as cached after fetch', async () => {
      mockFetcher.mockResolvedValueOnce([]);
      await cache.ensureYearCached(2025);
      expect(cache.isYearCached(2025)).toBe(true);
    });

    it('should check if all years are cached', async () => {
      mockFetcher.mockResolvedValueOnce([]);
      mockFetcher.mockResolvedValueOnce([]);

      expect(cache.areYearsCached([2025, 2026])).toBe(false);

      await cache.ensureYearCached(2025);
      expect(cache.areYearsCached([2025, 2026])).toBe(false);

      await cache.ensureYearCached(2026);
      expect(cache.areYearsCached([2025, 2026])).toBe(true);
    });

    it('should return empty array for uncached year', () => {
      expect(cache.getItemsForYear(2025)).toEqual([]);
    });

    it('should return items for cached year', async () => {
      const items = [
        createHistoryItem({ id: 'h1' }),
        createHistoryItem({ id: 'h2' }),
      ];
      mockFetcher.mockResolvedValueOnce(items);

      await cache.ensureYearCached(2025);
      expect(cache.getItemsForYear(2025)).toEqual(items);
    });

    it('should return combined items for multiple years', async () => {
      const items2025 = [
        createHistoryItem({ id: 'h1', cre: new Date('2025-06-15') }),
      ];
      const items2026 = [
        createHistoryItem({ id: 'h2', cre: new Date('2026-06-15') }),
      ];
      mockFetcher.mockResolvedValueOnce(items2025);
      mockFetcher.mockResolvedValueOnce(items2026);

      await cache.ensureYearsCached([2025, 2026]);

      const combined = cache.getItemsForYears([2025, 2026]);
      expect(combined).toHaveLength(2);
      expect(combined.map((i) => i.id)).toContain('h1');
      expect(combined.map((i) => i.id)).toContain('h2');
    });

    it('should return cached years list', async () => {
      mockFetcher.mockResolvedValueOnce([]);
      mockFetcher.mockResolvedValueOnce([]);

      await cache.ensureYearsCached([2026, 2025]); // Out of order
      expect(cache.getCachedYears()).toEqual([2025, 2026]); // Should be sorted
    });
  });

  describe('Fetch Operations', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should fetch year from API', async () => {
      const items = [createHistoryItem()];
      mockFetcher.mockResolvedValueOnce(items);

      const result = await cache.ensureYearCached(2025);

      expect(mockFetcher).toHaveBeenCalledWith(2025);
      expect(result.success).toBe(true);
      expect(result.items).toEqual(items);
    });

    it('should not fetch if year is already cached', async () => {
      mockFetcher.mockResolvedValueOnce([]);

      await cache.ensureYearCached(2025);
      mockFetcher.mockClear();

      await cache.ensureYearCached(2025);
      expect(mockFetcher).not.toHaveBeenCalled();
    });

    it('should return cached items without fetching again', async () => {
      const items = [createHistoryItem({ id: 'h1' })];
      mockFetcher.mockResolvedValueOnce(items);

      await cache.ensureYearCached(2025);
      mockFetcher.mockClear();

      const result = await cache.ensureYearCached(2025);
      expect(result.success).toBe(true);
      expect(result.items).toEqual(items);
      expect(mockFetcher).not.toHaveBeenCalled();
    });

    it('should handle fetch errors gracefully', async () => {
      mockFetcher.mockRejectedValueOnce(new Error('Network error'));

      const result = await cache.ensureYearCached(2025);

      expect(result.success).toBe(false);
      expect(result.error?.message).toBe('Network error');
      expect(result.items).toEqual([]);
      expect(cache.isYearCached(2025)).toBe(false);
    });

    it('should fetch multiple years', async () => {
      mockFetcher.mockResolvedValueOnce([createHistoryItem({ id: 'h1' })]);
      mockFetcher.mockResolvedValueOnce([createHistoryItem({ id: 'h2' })]);

      const result = await cache.ensureYearsCached([2025, 2026]);

      expect(mockFetcher).toHaveBeenCalledTimes(2);
      expect(result.success).toBe(true);
      expect(result.items).toHaveLength(2);
    });

    it('should report partial failure when one year fails', async () => {
      mockFetcher.mockResolvedValueOnce([createHistoryItem({ id: 'h1' })]);
      mockFetcher.mockRejectedValueOnce(new Error('Failed'));

      const result = await cache.ensureYearsCached([2025, 2026]);

      expect(result.success).toBe(false);
      expect(result.error?.message).toBe('Failed');
      expect(cache.isYearCached(2025)).toBe(true);
      expect(cache.isYearCached(2026)).toBe(false);
    });

    it('should wait for in-flight fetch instead of starting new one', async () => {
      let resolveFirst: (items: HistoryItem[]) => void;
      const firstFetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(firstFetchPromise);

      // Start first fetch
      const promise1 = cache.ensureYearCached(2025);

      // Start second fetch for same year - should wait for first
      const promise2 = cache.ensureYearCached(2025);

      expect(mockFetcher).toHaveBeenCalledTimes(1);

      // Resolve the fetch
      const items = [createHistoryItem({ id: 'h1' })];
      resolveFirst!(items);

      const [result1, result2] = await Promise.all([promise1, promise2]);

      expect(result1.items).toEqual(items);
      expect(result2.items).toEqual(items);
      expect(mockFetcher).toHaveBeenCalledTimes(1);
    });
  });

  describe('SSE Mutation Methods', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should add items to cached year', async () => {
      mockFetcher.mockResolvedValueOnce([]);
      await cache.ensureYearCached(2025);

      const newItem = createHistoryItem({
        id: 'new-1',
        cre: new Date('2025-06-15'),
      });
      cache.addItems([newItem]);

      expect(cache.getItemsForYear(2025)).toContainEqual(newItem);
    });

    it('should not add duplicate items', async () => {
      const existingItem = createHistoryItem({
        id: 'h1',
        cre: new Date('2025-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([existingItem]);
      await cache.ensureYearCached(2025);

      // Try to add same item again
      cache.addItems([existingItem]);

      expect(cache.getItemsForYear(2025)).toHaveLength(1);
    });

    it('should ignore items for uncached years', () => {
      // Year 2025 is not cached
      const item = createHistoryItem({ id: 'h1', cre: new Date('2025-06-15') });
      cache.addItems([item]);

      // Should not throw, and year should still be uncached
      expect(cache.isYearCached(2025)).toBe(false);
    });

    it('should remove items from cached years', async () => {
      const item1 = createHistoryItem({
        id: 'h1',
        cre: new Date('2025-06-15'),
      });
      const item2 = createHistoryItem({
        id: 'h2',
        cre: new Date('2025-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([item1, item2]);
      await cache.ensureYearCached(2025);

      cache.removeItems(['h1']);

      const items = cache.getItemsForYear(2025);
      expect(items).toHaveLength(1);
      expect(items[0].id).toBe('h2');
    });

    it('should remove items from multiple years', async () => {
      const item2025 = createHistoryItem({
        id: 'h1',
        cre: new Date('2025-06-15'),
      });
      const item2026 = createHistoryItem({
        id: 'h2',
        cre: new Date('2026-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([item2025]);
      mockFetcher.mockResolvedValueOnce([item2026]);
      await cache.ensureYearsCached([2025, 2026]);

      // Remove both items
      cache.removeItems(['h1', 'h2']);

      expect(cache.getItemsForYear(2025)).toHaveLength(0);
      expect(cache.getItemsForYear(2026)).toHaveLength(0);
    });
  });

  describe('SSE Buffering During Fetch', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should buffer additions during fetch and apply after', async () => {
      let resolveFirst: (items: HistoryItem[]) => void;
      const fetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(fetchPromise);

      // Start fetch
      const fetchResultPromise = cache.ensureYearCached(2025);

      // SSE event arrives during fetch
      const sseItem = createHistoryItem({
        id: 'sse-item',
        cre: new Date('2025-06-15'),
      });
      cache.addItems([sseItem]);

      // Complete the fetch with different items
      const fetchedItems = [
        createHistoryItem({ id: 'fetched-item', cre: new Date('2025-06-15') }),
      ];
      resolveFirst!(fetchedItems);

      await fetchResultPromise;

      // Both items should be in cache
      const items = cache.getItemsForYear(2025);
      expect(items.map((i) => i.id)).toContain('fetched-item');
      expect(items.map((i) => i.id)).toContain('sse-item');
    });

    it('should buffer removals during fetch and apply after', async () => {
      let resolveFirst: (items: HistoryItem[]) => void;
      const fetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(fetchPromise);

      // Start fetch
      const fetchResultPromise = cache.ensureYearCached(2025);

      // SSE removal arrives during fetch
      cache.removeItems(['item-to-remove']);

      // Complete fetch with item that should be removed
      const fetchedItems = [
        createHistoryItem({
          id: 'item-to-remove',
          cre: new Date('2025-06-15'),
        }),
        createHistoryItem({ id: 'item-to-keep', cre: new Date('2025-06-15') }),
      ];
      resolveFirst!(fetchedItems);

      await fetchResultPromise;

      // Only the non-removed item should be in cache
      const items = cache.getItemsForYear(2025);
      expect(items.map((i) => i.id)).not.toContain('item-to-remove');
      expect(items.map((i) => i.id)).toContain('item-to-keep');
    });

    it('should not add buffered item if it already exists in fetch result', async () => {
      let resolveFirst: (items: HistoryItem[]) => void;
      const fetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(fetchPromise);

      // Start fetch
      const fetchResultPromise = cache.ensureYearCached(2025);

      // SSE event arrives during fetch with same ID
      const sseItem = createHistoryItem({
        id: 'same-id',
        cre: new Date('2025-06-15'),
      });
      cache.addItems([sseItem]);

      // Fetch returns item with same ID
      const fetchedItem = createHistoryItem({
        id: 'same-id',
        cre: new Date('2025-06-15'),
      });
      resolveFirst!([fetchedItem]);

      await fetchResultPromise;

      // Should only have one item
      expect(cache.getItemsForYear(2025)).toHaveLength(1);
    });
  });

  describe('Budget Change During Fetch', () => {
    it('should discard fetch results if budget changed during fetch', async () => {
      cache.setBudgetContext('budget-1');

      let resolveFirst: (items: HistoryItem[]) => void;
      const fetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(fetchPromise);

      // Start fetch for budget-1
      const fetchResultPromise = cache.ensureYearCached(2025);

      // Switch budget during fetch
      cache.setBudgetContext('budget-2');

      // Complete the fetch
      resolveFirst!([createHistoryItem({ id: 'h1' })]);

      const result = await fetchResultPromise;

      // Result should indicate failure due to budget change
      expect(result.success).toBe(false);
      expect(result.error?.message).toContain('Budget changed');

      // Cache should be empty (was cleared when budget changed)
      expect(cache.isYearCached(2025)).toBe(false);
    });
  });

  describe('Clear Method', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should clear all cached data', async () => {
      mockFetcher.mockResolvedValueOnce([createHistoryItem()]);
      mockFetcher.mockResolvedValueOnce([createHistoryItem()]);

      await cache.ensureYearsCached([2025, 2026]);
      expect(cache.getCachedYears()).toEqual([2025, 2026]);

      cache.clear();

      expect(cache.getCachedYears()).toEqual([]);
      expect(cache.isYearCached(2025)).toBe(false);
      expect(cache.isYearCached(2026)).toBe(false);
    });

    it('should preserve budget context when clearing', async () => {
      mockFetcher.mockResolvedValueOnce([]);
      await cache.ensureYearCached(2025);

      cache.clear();

      // Budget context should still be set
      expect(cache.getCurrentBudgetId()).toBe('budget-1');
    });
  });

  describe('findItemsByIds', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should find items by their IDs across cached years', async () => {
      const item2025 = createHistoryItem({
        id: 'h1',
        flowId: 'item-1',
        pos: 1,
        cre: new Date('2025-06-15'),
      });
      const item2026 = createHistoryItem({
        id: 'h2',
        flowId: 'item-2',
        pos: 1,
        cre: new Date('2026-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([item2025]);
      mockFetcher.mockResolvedValueOnce([item2026]);
      await cache.ensureYearsCached([2025, 2026]);

      const found = cache.findItemsByIds(['h1', 'h2']);

      expect(found).toHaveLength(2);
      expect(found.map((i) => i.id)).toContain('h1');
      expect(found.map((i) => i.id)).toContain('h2');
    });

    it('should return empty array when no items match', async () => {
      const item = createHistoryItem({ id: 'h1', cre: new Date('2025-06-15') });
      mockFetcher.mockResolvedValueOnce([item]);
      await cache.ensureYearCached(2025);

      const found = cache.findItemsByIds(['non-existent']);

      expect(found).toEqual([]);
    });

    it('should return partial matches when some IDs exist', async () => {
      const item = createHistoryItem({
        id: 'h1',
        flowId: 'item-1',
        pos: 1,
        cre: new Date('2025-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([item]);
      await cache.ensureYearCached(2025);

      const found = cache.findItemsByIds(['h1', 'non-existent']);

      expect(found).toHaveLength(1);
      expect(found[0].id).toBe('h1');
    });

    it('should return items with flowId and pos for optimistic state key generation', async () => {
      const item = createHistoryItem({
        id: 'h1',
        flowId: 'item-123',
        pos: 5,
        cre: new Date('2025-06-15'),
      });
      mockFetcher.mockResolvedValueOnce([item]);
      await cache.ensureYearCached(2025);

      const found = cache.findItemsByIds(['h1']);

      expect(found).toHaveLength(1);
      expect(found[0].flowId).toBe('item-123');
      expect(found[0].pos).toBe(5);
      // Verify key generation works
      const key = `${found[0].flowId}_${found[0].pos}`;
      expect(key).toBe('item-123_5');
    });
  });

  describe('removeEntriesByFlowId', () => {
    it('removes only the entries belonging to the deleted flow, across years', async () => {
      const keep = createHistoryItem({
        id: 'h-keep',
        flowId: 'flow-keep',
        cre: new Date('2025-06-15'),
      });
      const drop = createHistoryItem({
        id: 'h-drop',
        flowId: 'flow-drop',
        cre: new Date('2025-07-15'),
      });
      mockFetcher.mockResolvedValueOnce([keep, drop]);
      await cache.ensureYearCached(2025);

      cache.removeEntriesByFlowId('flow-drop');

      const found = cache.findItemsByIds(['h-keep', 'h-drop']);
      expect(found).toHaveLength(1);
      expect(found[0].id).toBe('h-keep');
    });
  });

  describe('isYearFetching', () => {
    beforeEach(() => {
      cache.setBudgetContext('budget-1');
    });

    it('should report year as not fetching initially', () => {
      expect(cache.isYearFetching(2025)).toBe(false);
    });

    it('should report year as fetching during fetch', async () => {
      let resolveFirst: (items: HistoryItem[]) => void;
      const fetchPromise = new Promise<HistoryItem[]>((resolve) => {
        resolveFirst = resolve;
      });
      mockFetcher.mockReturnValueOnce(fetchPromise);

      // Start fetch
      const fetchResultPromise = cache.ensureYearCached(2025);

      // Should be fetching
      expect(cache.isYearFetching(2025)).toBe(true);

      // Complete fetch
      resolveFirst!([]);
      await fetchResultPromise;

      // Should no longer be fetching
      expect(cache.isYearFetching(2025)).toBe(false);
    });
  });
});
