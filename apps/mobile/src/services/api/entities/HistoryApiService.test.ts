/**
 * Behavior tests for HistoryApiService reads. Slice 5.1 renamed the
 * budget-parent scoped read URL outright:
 * GET /api/budgets/:budgetId/history/flow/:flowId (was /history/item/:itemId),
 * matching the backend route rename - pinned here so the fetch site can never
 * silently drift back to the retired path.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { requestMock, fakeStore } = vi.hoisted(() => ({
  requestMock: vi.fn(),
  fakeStore: { budgetId: 'budget-1' as string | null },
}));

vi.mock('../ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: requestMock }) },
}));
vi.mock('../EntityStateStore', () => ({
  EntityStateStore: { getInstance: () => fakeStore },
}));
// The mutation pipeline is not exercised by these read tests; a minimal class
// satisfies the constructor (the REAL MutationPipeline has its own tests).
vi.mock('@eb-app/sse-client', () => ({
  MutationPipeline: class {},
}));

import { HistoryApiService } from './HistoryApiService';

const service = HistoryApiService.getInstance();

beforeEach(() => {
  requestMock.mockReset();
  fakeStore.budgetId = 'budget-1';
});

describe('getHistoryByFlowId (slice 5.1 /history/flow URL)', () => {
  it('fetches the flow-scoped history URL and transforms date fields', async () => {
    requestMock.mockResolvedValue([
      {
        id: 'h1',
        dt: '2026-07-01T12:00:00.000Z',
        due: '2026-07-02T12:00:00.000Z',
        pd: '2026-07-03T12:00:00.000Z',
      },
    ]);

    const result = await service.getHistoryByFlowId('flow-1');

    expect(requestMock).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/history/flow/flow-1',
    );
    expect(result).toHaveLength(1);
    expect(result[0].dt).toEqual(new Date('2026-07-01T12:00:00.000Z'));
    expect(result[0].due).toEqual(new Date('2026-07-02T12:00:00.000Z'));
    expect(result[0].pd).toEqual(new Date('2026-07-03T12:00:00.000Z'));
  });

  it('returns [] without a selected budget (no request made)', async () => {
    fakeStore.budgetId = null;
    expect(await service.getHistoryByFlowId('flow-1')).toEqual([]);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it('swallows request errors into an empty result', async () => {
    requestMock.mockRejectedValue(new Error('boom'));
    expect(await service.getHistoryByFlowId('flow-1')).toEqual([]);
  });
});
