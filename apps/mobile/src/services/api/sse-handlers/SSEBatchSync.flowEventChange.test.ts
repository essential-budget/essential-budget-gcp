/**
 * Behavior tests for the Flow Event Change paths of the batch SSE handlers
 * (the 'flow-event' entityType string is the wire contract since the slice
 * 5.2 rename). Locks the bulk merge-by-schId+pos (the planner
 * drag/reorder echo), the stale-version gate inside a bulk event, and the
 * composite updatedChangeRecords merge.
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('./SSESystemSync', () => ({
  acknowledgeEvent: vi.fn(),
}));

import { handleBulkUpdate, handleCompositeUpdate } from './SSEBatchSync';
import { acknowledgeEvent } from './SSESystemSync';
import type { EntityStateStore } from '../EntityStateStore';
import type { FlowEventChange } from '@my-eb-app/shared/types/budget-tracker';

const BUDGET = 'budget-1';

function change(overrides: Partial<FlowEventChange> = {}): FlowEventChange {
  return {
    id: 'change-1',
    budgetId: BUDGET,
    itemId: 'item-1',
    schId: 'sch-1',
    pos: 2,
    sort: 1.5,
    ver: 2,
    upd: '2026-07-10T12:00:00.000Z',
    ...overrides,
  } as FlowEventChange;
}

function makeStore(changes: FlowEventChange[] | null) {
  return {
    budgetId: BUDGET,
    lastEventTimestamp: 0,
    currentBudgets: null,
    currentAccounts: null,
    currentCategories: null,
    currentFlows: null as unknown[] | null,
    currentSelectedFlow: null as { id: string } | null,
    rawChanges: changes,
    setChanges: vi.fn(),
    setFlows: vi.fn(),
    setSelectedFlow: vi.fn(),
    hasPendingOptimistic: vi.fn(() => false),
    confirmOptimistic: vi.fn(),
    refetchCurrentBudget: vi.fn(),
    isStaleVersion: (
      eventVer: number | undefined,
      localVer: number | undefined,
    ) =>
      eventVer !== undefined && localVer !== undefined && eventVer <= localVer,
  };
}

const asStore = (s: ReturnType<typeof makeStore>) =>
  s as unknown as EntityStateStore;

describe('handleBulkUpdate - item-event (Flow Event Change) rows', () => {
  it('merges a reorder echo into the changes cache by schId+pos', () => {
    const store = makeStore([change({ sort: 1.5 })]);

    handleBulkUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'updated',
      timestamp: '2026-07-10T12:00:01.000Z',
      changes: [
        {
          entityType: 'flow-event', // wire string, renamed in slice 5.2
          entityId: '2',
          data: change({ sort: 3.5, ver: 3 }),
        },
        {
          entityType: 'flow-event',
          entityId: '7',
          data: change({ id: 'change-2', pos: 7, sort: 4.5, ver: 1 }),
        },
      ],
    });

    expect(store.setChanges).toHaveBeenCalledTimes(1);
    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(2);
    expect(next.find((c) => c.pos === 2)!.sort).toBe(3.5);
    expect(next.find((c) => c.pos === 7)!.sort).toBe(4.5);
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('keeps the local row when the bulk row is stale', () => {
    const store = makeStore([change({ sort: 1.5, ver: 5 })]);

    handleBulkUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'updated',
      changes: [
        {
          entityType: 'flow-event',
          entityId: '2',
          data: change({ sort: 9.9, ver: 4 }),
        },
      ],
    });

    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next[0].sort).toBe(1.5);
  });

  it('removes a row for a data-less bulk change (itemId + pos)', () => {
    const store = makeStore([change()]);

    handleBulkUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'updated',
      changes: [{ entityType: 'flow-event', entityId: '2', itemId: 'item-1' }],
    });

    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(0);
  });
});

describe('handleCompositeUpdate - Flow Event Change records', () => {
  it('merges updatedChangeRecords by schId+pos', () => {
    const store = makeStore([change({ sort: 1.5 })]);

    handleCompositeUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'updated',
      timestamp: '2026-07-10T12:00:01.000Z',
      affectedEntities: { flowEvents: [] },
      data: {
        updatedChangeRecords: [
          change({ sort: 8.5, ver: 3 }),
          change({ id: 'change-2', pos: 7, sort: 9.5 }),
        ],
      },
    });

    expect(store.setChanges).toHaveBeenCalledTimes(1);
    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(2);
    expect(next.find((c) => c.pos === 2)!.sort).toBe(8.5);
  });

  it('removes deleted change records by id (flowEvents) on delete composites', () => {
    const store = makeStore([change(), change({ id: 'change-2', pos: 7 })]);

    handleCompositeUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'deleted',
      affectedEntities: { flowEvents: ['change-2'] },
    });

    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe('change-1');
  });

  it('drops removed flows and clears the selection when the selected flow was deleted', () => {
    const store = makeStore([]);
    store.currentFlows = [{ id: 'item-1' }, { id: 'item-2' }];
    store.currentSelectedFlow = { id: 'item-1' };

    handleCompositeUpdate(asStore(store), {
      budgetId: BUDGET,
      operation: 'deleted',
      affectedEntities: { flows: ['item-1'] },
    });

    expect(store.setFlows).toHaveBeenCalledWith([{ id: 'item-2' }]);
    expect(store.setSelectedFlow).toHaveBeenCalledWith(null);
  });
});
