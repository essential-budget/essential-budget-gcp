import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock ApiService singleton before importing the service under test
const { mockGetHistory, mockCreateHistoryEntry } = vi.hoisted(() => ({
  mockGetHistory: vi.fn(),
  mockCreateHistoryEntry: vi.fn(),
}));

vi.mock('@/services/api/ApiService', () => ({
  ApiService: {
    getInstance: () => ({
      getHistory: mockGetHistory,
      createHistoryEntry: mockCreateHistoryEntry,
    }),
  },
}));

import { ApiHistoryService } from './ApiHistoryService';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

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

describe('ApiHistoryService.createHistoryItem (slice 5.1 wire key)', () => {
  beforeEach(() => {
    mockCreateHistoryEntry.mockReset();
    mockCreateHistoryEntry.mockResolvedValue(undefined);
  });

  it('sends the payload under the flowEvent key (itemEvent is gone)', async () => {
    const service = new ApiHistoryService();
    const historyItem: HistoryItem = {
      id: 'hist-1',
      upd: '2026-07-11T12:00:00.000Z',
      sts: 'R',
      dt: new Date('2026-07-01T12:00:00.000Z'),
      flowId: 'flow-1',
      schId: 'sch-1',
      pos: 3,
      due: new Date('2026-07-01T12:00:00.000Z'),
      nm: 'Groceries',
      amt: 2500,
      bgtAmt: 2000,
      actId: 'acc-1',
      catId: 'cat-1',
      catTyp: 'E',
      catNm: 'Food',
    };

    await service.createHistoryItem(historyItem);

    expect(mockCreateHistoryEntry).toHaveBeenCalledTimes(1);
    const payload = mockCreateHistoryEntry.mock.calls[0][0];
    expect(payload).not.toHaveProperty('itemEvent');
    expect(payload.status).toBe('R');
    expect(payload.flowEvent).toMatchObject({
      schId: 'sch-1',
      pos: 3,
      amt: 2500,
      schedule: { amt: 2000 },
      item: { id: 'flow-1', nm: 'Groceries', act: 'acc-1', cat: 'cat-1' },
    });
  });
});
