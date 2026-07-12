/**
 * Behavior tests for ChangeApiService (Flow Event Change API operations;
 * type vocabulary renamed in slice 1.3 - the '/changes' + '/items/...' URLS,
 * the optimistic entityType 'flow-event', and the entity-key formats are
 * unchanged wire/pipeline contracts and are asserted here so a rename can
 * never silently break them).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FlowEventChange } from '@my-eb-app/shared/types/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

const { requestMock, fakeStore, pipelineCalls } = vi.hoisted(() => {
  const requestMock = vi.fn();
  const fakeStore = {
    budgetId: 'budget-1' as string | null,
    currentChanges: [] as unknown[],
    setChanges: vi.fn(),
    trackOptimistic: vi.fn(),
    rollbackOptimistic: vi.fn(),
  };
  const pipelineCalls: Array<{
    entityType: string;
    entityKey: string;
    operation: string;
  }> = [];
  return { requestMock, fakeStore, pipelineCalls };
});

vi.mock('../ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: requestMock }) },
}));
vi.mock('../EntityStateStore', () => ({
  EntityStateStore: { getInstance: () => fakeStore },
}));
// Deterministic pipeline: optimistic apply -> api call -> rollback on error.
// The REAL MutationPipeline's retry/confirmation behavior has its own tests in
// @eb-app/sse-client; here we only need the call contract.
vi.mock('@eb-app/sse-client', () => ({
  MutationPipeline: class {
    async executeMutation(
      entityType: string,
      entityKey: string,
      ops: {
        operation: string;
        optimisticUpdate: () => unknown;
        apiCall: () => Promise<unknown>;
        rollback: () => void;
      },
    ) {
      pipelineCalls.push({ entityType, entityKey, operation: ops.operation });
      ops.optimisticUpdate();
      try {
        return await ops.apiCall();
      } catch (error) {
        ops.rollback();
        throw error;
      }
    }
  },
}));

import { ChangeApiService } from './ChangeApiService';

function change(overrides: Partial<FlowEventChange> = {}): FlowEventChange {
  return {
    id: 'change-1',
    budgetId: 'budget-1',
    itemId: 'item-1',
    schId: 'sch-1',
    pos: 2,
    amt: 2500,
    upd: '2026-07-10T12:00:00.000Z',
    ...overrides,
  } as FlowEventChange;
}

const service = ChangeApiService.getInstance();

beforeEach(() => {
  requestMock.mockReset();
  fakeStore.budgetId = 'budget-1';
  fakeStore.currentChanges = [];
  fakeStore.setChanges.mockClear();
  fakeStore.trackOptimistic.mockClear();
  fakeStore.rollbackOptimistic.mockClear();
  pipelineCalls.length = 0;
});

describe('reads', () => {
  it('loadChanges fetches the legacy /changes URL and stores the result', async () => {
    const rows = [change()];
    requestMock.mockResolvedValue(rows);

    await service.loadChanges();

    expect(requestMock).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/changes',
    );
    expect(fakeStore.setChanges).toHaveBeenCalledWith(rows);
  });

  it('loadChanges clears state without a budget and on failure', async () => {
    fakeStore.budgetId = null;
    await service.loadChanges();
    expect(fakeStore.setChanges).toHaveBeenCalledWith([]);

    fakeStore.budgetId = 'budget-1';
    fakeStore.setChanges.mockClear();
    requestMock.mockRejectedValue(new Error('boom'));
    await service.loadChanges();
    expect(fakeStore.setChanges).toHaveBeenCalledWith([]);
  });

  it('getChangesByFlowId / getChangeByPosition hit the /flows/ URLs', async () => {
    requestMock.mockResolvedValue([change()]);
    await service.getChangesByFlowId('item-1');
    expect(requestMock).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/flows/item-1/changes',
    );

    requestMock.mockResolvedValue(change());
    await service.getChangeByPosition('item-1', 2);
    expect(requestMock).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/flows/item-1/changes/2',
    );
  });

  it('read helpers swallow errors into empty results', async () => {
    requestMock.mockRejectedValue(new Error('boom'));
    expect(await service.getChangesByFlowId('item-1')).toEqual([]);
    expect(await service.getChangeByPosition('item-1', 2)).toBeNull();
  });
});

describe('upsertChange', () => {
  it('creates through the pipeline with the sch-scoped entity key and sanitized payload', async () => {
    requestMock.mockResolvedValue(change());
    const opts: ApiCallOptions = { correlationId: 'cid-1', optimistic: true };

    await service.upsertChange(change({ ver: 3 }), opts);

    expect(pipelineCalls[0].entityType).toBe('change');
    expect(pipelineCalls[0].entityKey).toBe(
      'budget:budget-1:sch:sch-1:change:2',
    );
    // Optimistic tracking uses the 'flow-event' entity type (renamed with the
    // SSE wire in slice 5.2) + the schId|pos composite key.
    expect(fakeStore.trackOptimistic).toHaveBeenCalledWith(
      'cid-1',
      expect.objectContaining({
        entityType: 'flow-event',
        operation: 'create',
        tempId: 'sch-1|2',
      }),
    );
    const [method, url, payload] = requestMock.mock.calls[0];
    expect(method).toBe('POST');
    expect(url).toBe('/api/budgets/budget-1/changes');
    // Sanitized: only UpsertChangeSchema fields; no id / budgetId / upd / ver.
    expect(payload).toEqual({
      itemId: 'item-1',
      schId: 'sch-1',
      pos: 2,
      amt: 2500,
    });
  });

  it('rolls back the optimistic entry when the API call fails', async () => {
    fakeStore.currentChanges = [change({ id: 'existing' })];
    requestMock.mockRejectedValue(new Error('boom'));

    await expect(
      service.upsertChange(change(), {
        correlationId: 'cid-2',
        optimistic: true,
      }),
    ).rejects.toThrow('boom');

    // The pipeline rollback restored the previous list...
    expect(fakeStore.setChanges).toHaveBeenLastCalledWith(
      fakeStore.currentChanges,
    );
    // ...and the pending optimistic entry was cleaned up.
    expect(fakeStore.rollbackOptimistic).toHaveBeenCalledWith('cid-2');
  });

  it('throws without a selected budget', async () => {
    fakeStore.budgetId = null;
    await expect(service.upsertChange(change())).rejects.toThrow(
      'No budget selected',
    );
  });
});

describe('deletes', () => {
  it('deleteChange uses the change-id key and DELETE URL', async () => {
    fakeStore.currentChanges = [change()];
    requestMock.mockResolvedValue(undefined);

    await service.deleteChange('change-1', { correlationId: 'cid-3' });

    expect(pipelineCalls[0].entityKey).toBe('budget:budget-1:change:change-1');
    expect(requestMock).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/budget-1/changes/change-1',
      undefined,
      { correlationId: 'cid-3' },
    );
    const optimistic = fakeStore.setChanges.mock.calls[0][0];
    expect(optimistic).toEqual([]);
  });

  it('deleteChangeByPosition uses the item-scoped optimistic key and /flows URL', async () => {
    fakeStore.currentChanges = [change()];
    requestMock.mockResolvedValue(undefined);

    await service.deleteChangeByPosition('item-1', 2);

    expect(pipelineCalls[0].entityKey).toBe(
      'budget:budget-1:flow:item-1:change:2',
    );
    expect(requestMock).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/budget-1/flows/item-1/changes/2',
      undefined,
      { correlationId: undefined },
    );
  });
});

describe('bulkUpsertChanges (planner drag/reorder path)', () => {
  it('applies optimistic merge by schId+pos and POSTs sanitized rows', async () => {
    fakeStore.currentChanges = [change({ sort: 1.5 })];
    requestMock.mockResolvedValue(undefined);

    await service.bulkUpsertChanges(
      [change({ sort: 3.5 }), change({ id: 'c2', pos: 7, sort: 4.5 })],
      { correlationId: 'cid-4', optimistic: true },
    );

    const optimistic = fakeStore.setChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(optimistic).toHaveLength(2);
    expect(optimistic.find((c) => c.pos === 2)!.sort).toBe(3.5);

    expect(fakeStore.trackOptimistic).toHaveBeenCalledWith(
      'cid-4',
      expect.objectContaining({
        entityType: 'flow-event',
        entityId: 'bulk-cid-4',
      }),
    );
    const [method, url, body] = requestMock.mock.calls[0];
    expect(method).toBe('POST');
    expect(url).toBe('/api/budgets/budget-1/flows/events/changes/bulk');
    expect(
      (body as { changes: Array<Record<string, unknown>> }).changes[0].id,
    ).toBeUndefined();
  });

  it('rolls back to the previous list when the bulk POST fails', async () => {
    const previous = [change({ sort: 1.5 })];
    fakeStore.currentChanges = previous;
    requestMock.mockRejectedValue(new Error('boom'));

    await expect(
      service.bulkUpsertChanges([change({ sort: 9.9 })], {
        correlationId: 'cid-5',
        optimistic: true,
      }),
    ).rejects.toThrow('boom');

    expect(fakeStore.setChanges).toHaveBeenLastCalledWith(previous);
    expect(fakeStore.rollbackOptimistic).toHaveBeenCalledWith('cid-5');
  });

  it('no-ops on an empty batch', async () => {
    await service.bulkUpsertChanges([]);
    expect(requestMock).not.toHaveBeenCalled();
  });
});
