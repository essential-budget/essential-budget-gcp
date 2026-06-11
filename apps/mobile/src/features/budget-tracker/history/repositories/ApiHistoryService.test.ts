import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock ApiService singleton before importing the service under test
const { mockGetHistory } = vi.hoisted(() => ({
  mockGetHistory: vi.fn(),
}));

vi.mock('@/services/api/ApiService', () => ({
  ApiService: {
    getInstance: () => ({
      getHistory: mockGetHistory,
    }),
  },
}));

import { ApiHistoryService } from './ApiHistoryService';

describe('ApiHistoryService.getHistoryItemsWithCursor', () => {
  beforeEach(() => {
    mockGetHistory.mockReset();
    mockGetHistory.mockResolvedValue([]);
  });

  // Regression tests: the pagination cursor used to be silently discarded
  // (parameter named _startAfterDoc, never read), so every load-more
  // request refetched page 1 and history beyond the first 100 rows was
  // unreachable in the UI.

  it('passes the numeric cursor as the offset', async () => {
    const service = new ApiHistoryService();
    await service.getHistoryItemsWithCursor('query', 100, 100, undefined);

    expect(mockGetHistory).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 100, limit: 100, searchText: 'query' }),
    );
  });

  it('omits offset for the first page (null or zero cursor)', async () => {
    const service = new ApiHistoryService();

    await service.getHistoryItemsWithCursor(null, null, 100, undefined);
    expect(mockGetHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: undefined }),
    );

    await service.getHistoryItemsWithCursor(null, 0, 100, undefined);
    expect(mockGetHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: undefined }),
    );
  });

  it('reports hasMoreRows only when the page is full', async () => {
    const service = new ApiHistoryService();

    mockGetHistory.mockResolvedValue(new Array(100).fill({ id: 'x' }));
    const full = await service.getHistoryItemsWithCursor(null, null, 100);
    expect(full.hasMoreRows).toBe(true);

    mockGetHistory.mockResolvedValue(new Array(40).fill({ id: 'x' }));
    const partial = await service.getHistoryItemsWithCursor(null, 100, 100);
    expect(partial.hasMoreRows).toBe(false);
  });
});
