/**
 * Behavior tests for handleFlowEventChangeUpdate (the SSE 'flow-event'
 * handler; renamed from handleItemEventUpdate in the Item -> Flow migration,
 * slice 1.3). The wire event shape is unchanged: these lock the created /
 * updated / deleted application onto the changes cache, the stale-version
 * gate, the optimistic-confirmation short-circuit, and the deliberate-skip
 * ACKs.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./SSESystemSync', () => ({
  acknowledgeEvent: vi.fn(),
}));

import { handleFlowEventChangeUpdate, handleFlowUpdate } from './SSEEntitySync';
import { acknowledgeEvent } from './SSESystemSync';
import type { EntityStateStore } from '../EntityStateStore';
import type { FlowEventChangeEvent } from '../../DataSyncSSEService';
import type { FlowEventChange } from '@my-eb-app/shared/types/budget-tracker';

const BUDGET = 'budget-1';

interface FakeStore {
  budgetId: string | null;
  lastEventTimestamp: number;
  rawChanges: FlowEventChange[] | null;
  setChanges: ReturnType<typeof vi.fn>;
  hasPendingOptimistic: ReturnType<typeof vi.fn>;
  confirmOptimistic: ReturnType<typeof vi.fn>;
  refetchCurrentBudget: ReturnType<typeof vi.fn>;
  isStaleVersion: (
    eventVer: number | undefined,
    localVer: number | undefined,
  ) => boolean;
}

function makeStore(changes: FlowEventChange[] | null): FakeStore {
  return {
    budgetId: BUDGET,
    lastEventTimestamp: 0,
    rawChanges: changes,
    setChanges: vi.fn(),
    hasPendingOptimistic: vi.fn(() => false),
    confirmOptimistic: vi.fn(),
    refetchCurrentBudget: vi.fn(),
    // Mirrors EntityStateStore semantics: an event is stale when both
    // versions exist and the event's is not newer.
    isStaleVersion: (eventVer, localVer) =>
      eventVer !== undefined && localVer !== undefined && eventVer <= localVer,
  };
}

const asStore = (s: FakeStore) => s as unknown as EntityStateStore;

function change(overrides: Partial<FlowEventChange> = {}): FlowEventChange {
  return {
    id: 'change-1',
    budgetId: BUDGET,
    itemId: 'item-1',
    schId: 'sch-1',
    pos: 2,
    amt: 2500,
    ver: 2,
    upd: '2026-07-10T12:00:00.000Z',
    ...overrides,
  } as FlowEventChange;
}

function event(
  overrides: Partial<FlowEventChangeEvent> = {},
): FlowEventChangeEvent {
  return {
    eventType: 'flow-event',
    operation: 'updated',
    entityId: 'change-1',
    budgetId: BUDGET,
    itemId: 'item-1',
    timestamp: '2026-07-10T12:00:01.000Z',
    data: change(),
    ...overrides,
  } as FlowEventChangeEvent;
}

beforeEach(() => {
  vi.mocked(acknowledgeEvent).mockClear();
});

describe('handleFlowEventChangeUpdate', () => {
  it('appends a created change that is not in the cache', () => {
    const store = makeStore([]);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ operation: 'created' }),
    );

    expect(store.setChanges).toHaveBeenCalledTimes(1);
    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(1);
    expect(next[0].schId).toBe('sch-1');
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('replaces an updated change matched by schId+pos when newer', () => {
    const store = makeStore([change({ ver: 1, amt: 1000 })]);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ data: change({ ver: 2, amt: 2500 }) }),
    );

    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(1);
    expect(next[0].amt).toBe(2500);
  });

  it('drops a stale update (event ver <= local ver) but still ACKs', () => {
    const store = makeStore([change({ ver: 5 })]);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ data: change({ ver: 5 }) }),
    );

    expect(store.setChanges).not.toHaveBeenCalled();
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('removes a deleted change by schId+pos', () => {
    const store = makeStore([change(), change({ id: 'other', pos: 9 })]);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ operation: 'deleted' }),
    );

    const next = store.setChanges.mock.calls[0][0] as FlowEventChange[];
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe('other');
  });

  it('confirms a pending optimistic mutation instead of re-applying it', () => {
    const store = makeStore([change({ ver: 1, amt: 1000 })]);
    store.hasPendingOptimistic = vi.fn(() => true);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ correlationId: 'cid-own' } as Partial<FlowEventChangeEvent>),
    );

    expect(store.confirmOptimistic).toHaveBeenCalledWith(
      'cid-own',
      expect.objectContaining({ schId: 'sch-1', pos: 2 }),
    );
    // Updated data still lands in the cache for the 'updated' operation.
    expect(store.setChanges).toHaveBeenCalledTimes(1);
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('ACK-skips an event for another budget without touching state', () => {
    const store = makeStore([change()]);

    handleFlowEventChangeUpdate(
      asStore(store),
      event({ budgetId: 'other-budget' }),
    );

    expect(store.setChanges).not.toHaveBeenCalled();
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('ACK-skips when changes are not loaded yet', () => {
    const store = makeStore(null);

    handleFlowEventChangeUpdate(asStore(store), event());

    expect(store.setChanges).not.toHaveBeenCalled();
    expect(acknowledgeEvent).toHaveBeenCalled();
  });

  it('forces a refetch on an out-of-order event', () => {
    const store = makeStore([change()]);
    store.lastEventTimestamp = Date.parse('2026-07-10T13:00:00.000Z');

    handleFlowEventChangeUpdate(asStore(store), event());

    expect(store.refetchCurrentBudget).toHaveBeenCalled();
    expect(store.setChanges).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// handleFlowUpdate (parent 'flow' events): selected-flow re-selection paths.
// ---------------------------------------------------------------------------

interface FakeFlowStore {
  budgetId: string | null;
  lastEventTimestamp: number;
  currentFlows: unknown[] | null;
  currentSelectedFlow: { id: string } | null;
  setFlows: ReturnType<typeof vi.fn>;
  setSelectedFlow: ReturnType<typeof vi.fn>;
  hasPendingOptimistic: ReturnType<typeof vi.fn>;
  confirmOptimistic: ReturnType<typeof vi.fn>;
  isStaleVersion: (
    eventVer: number | undefined,
    localVer: number | undefined,
  ) => boolean;
}

function makeFlowStore(
  flows: unknown[] | null,
  selected: { id: string } | null = null,
): FakeFlowStore {
  return {
    budgetId: BUDGET,
    lastEventTimestamp: 0,
    currentFlows: flows,
    currentSelectedFlow: selected,
    setFlows: vi.fn(),
    setSelectedFlow: vi.fn(),
    hasPendingOptimistic: vi.fn(() => false),
    confirmOptimistic: vi.fn(),
    isStaleVersion: (eventVer, localVer) =>
      eventVer !== undefined && localVer !== undefined && eventVer <= localVer,
  };
}

const flow = (over: Record<string, unknown> = {}) => ({
  id: 'item-1',
  nm: 'Groceries',
  bgt: BUDGET,
  sch: [],
  ver: 2,
  ...over,
});

function flowEvent(overrides: Record<string, unknown> = {}) {
  return {
    eventType: 'flow',
    operation: 'updated',
    entityId: 'item-1',
    budgetId: BUDGET,
    timestamp: '2026-07-10T12:00:01.000Z',
    data: flow(),
    ...overrides,
  } as never;
}

describe('handleFlowUpdate (parent flow events)', () => {
  it('appends a created flow that is not in the cache', () => {
    const store = makeFlowStore([]);
    handleFlowUpdate(
      asStore(store as never),
      flowEvent({ operation: 'created' }),
    );
    expect(store.setFlows).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'item-1' }),
    ]);
  });

  it('re-selects the updated flow when it is the selected one', () => {
    const store = makeFlowStore([flow({ ver: 1 })], { id: 'item-1' });
    handleFlowUpdate(asStore(store as never), flowEvent());
    expect(store.setFlows).toHaveBeenCalled();
    expect(store.setSelectedFlow).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1', ver: 2 }),
    );
  });

  it('re-selects through the optimistic-confirmation short-circuit too', () => {
    const store = makeFlowStore([flow({ ver: 1 })], { id: 'item-1' });
    store.hasPendingOptimistic = vi.fn(() => true);
    handleFlowUpdate(
      asStore(store as never),
      flowEvent({ correlationId: 'corr-9' }),
    );
    expect(store.confirmOptimistic).toHaveBeenCalledWith(
      'corr-9',
      expect.objectContaining({ id: 'item-1' }),
    );
    expect(store.setSelectedFlow).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1', ver: 2 }),
    );
  });
});
