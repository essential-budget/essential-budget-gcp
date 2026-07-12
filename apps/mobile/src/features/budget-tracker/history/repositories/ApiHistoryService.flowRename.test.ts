/**
 * Slice 2.1 (Item -> Flow rename): the history service's parent-scoped read
 * now delegates to the ApiService's Flow-named method (getHistoryByFlowId);
 * the HistoryService interface member (getByFlowId, renamed with slice 6.1) is
 * vocabulary.
 */

import { describe, it, expect, vi } from 'vitest';

const { fakeApiService } = vi.hoisted(() => ({
  fakeApiService: {
    getHistoryByFlowId: vi.fn(async (_flowId: string) => [
      { id: 'h1', flowId: 'item-1' },
    ]),
    selectedHistoryItem$: { fake: 'observable' },
    historyRefreshTrigger$: { fake: 'observable' },
  },
}));

vi.mock('@/services/api/ApiService', () => ({
  ApiService: { getInstance: () => fakeApiService },
}));

import { ApiHistoryService } from './ApiHistoryService';

describe('ApiHistoryService parent-scoped read (Flow-named ApiService method)', () => {
  it('getByFlowId delegates to getHistoryByFlowId with the parent id', async () => {
    const service = new ApiHistoryService();
    const result = await service.getByFlowId('item-1');
    expect(fakeApiService.getHistoryByFlowId).toHaveBeenCalledWith('item-1');
    expect(result).toEqual([{ id: 'h1', flowId: 'item-1' }]);
  });

  it('getCountByFlowId counts the parent-scoped entries', async () => {
    const service = new ApiHistoryService();
    await expect(service.getCountByFlowId('item-1')).resolves.toBe(1);
    expect(fakeApiService.getHistoryByFlowId).toHaveBeenCalledWith('item-1');
  });
});
