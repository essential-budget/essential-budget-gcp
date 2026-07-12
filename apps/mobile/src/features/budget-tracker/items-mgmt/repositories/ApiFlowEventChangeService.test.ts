/**
 * Behavior tests for ApiFlowEventChangeService (renamed from
 * ApiItemChangeService, slice 1.3): the ApiService delegation surface and the
 * planner drag/reorder logic (reorderFlowEvent) that turns a drop position
 * into FlowEventChange upserts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type {
  FlowEventChange,
  GridFlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const { fakeApiService } = vi.hoisted(() => ({
  fakeApiService: {
    changes$: { fake: 'observable' },
    currentChanges: [] as unknown[],
    loadChanges: vi.fn(async () => undefined),
    getChangesByFlowId: vi.fn(async (_itemId: string) => [] as unknown[]),
    getChangeByPosition: vi.fn(
      async (_itemId: string, _pos: number) => null as unknown,
    ),
    upsertChange: vi.fn(async (_change: unknown, _opts?: unknown) => undefined),
    deleteChange: vi.fn(async (_id: string, _opts?: unknown) => undefined),
    deleteChangeByPosition: vi.fn(
      async (_itemId: string, _pos: number, _opts?: unknown) => undefined,
    ),
    bulkUpsertChanges: vi.fn(
      async (_changes: unknown[], _opts?: unknown) => undefined,
    ),
  },
}));

vi.mock('@/services/api/ApiService', () => ({
  ApiService: { getInstance: () => fakeApiService },
}));

import { ApiFlowEventChangeService } from './ApiFlowEventChangeService';

const DAY = new Date('2026-07-08T12:00:00.000Z');

function change(overrides: Partial<FlowEventChange> = {}): FlowEventChange {
  return {
    id: 'change-1',
    budgetId: 'budget-1',
    itemId: 'item-A',
    schId: 'sch-1',
    pos: 0,
    upd: '2026-07-10T12:00:00.000Z',
    ...overrides,
  } as FlowEventChange;
}

/** A minimal planner FlowEvent row (no header). */
function flowEvent(
  itemId: string,
  sort: number,
  overrides: Record<string, unknown> = {},
): GridFlowEvent {
  return {
    id: `${itemId}-0`,
    header: false,
    payOn: DAY,
    dueOn: DAY,
    sort,
    pos: 0,
    schId: 'sch-1',
    item: {
      id: itemId,
      bgt: 'budget-1',
      sort,
      amt: 100,
      category: { typ: 'E' },
    },
    ...overrides,
  } as unknown as GridFlowEvent;
}

const service = new ApiFlowEventChangeService();

beforeEach(() => {
  for (const m of Object.values(fakeApiService)) {
    if (typeof m === 'function' && 'mockClear' in m) m.mockClear();
  }
  fakeApiService.currentChanges = [];
});

describe('ApiService delegation surface', () => {
  it('exposes the changes$ stream and loads changes for a budget', async () => {
    expect(service.changes$).toBe(
      fakeApiService.changes$ as unknown as typeof service.changes$,
    );

    await service.setBudgetId('user-1', 'budget-1');
    expect(fakeApiService.loadChanges).toHaveBeenCalledTimes(1);

    await service.setBudgetId('user-1', null);
    expect(fakeApiService.loadChanges).toHaveBeenCalledTimes(1); // unchanged

    await service.loadChanges();
    expect(fakeApiService.loadChanges).toHaveBeenCalledTimes(2);
  });

  it('reads changes through the ApiService', async () => {
    fakeApiService.currentChanges = [
      change(),
      change({ id: 'c2', schId: 's9' }),
    ];

    expect(await service.getFlowEventChanges()).toHaveLength(2);
    expect(service.getCurrentChanges()).toHaveLength(2);
    expect(service.getChangeCount('item-A')).toBe(2);
    expect(service.getChangesForSchedule('s9')).toHaveLength(1);

    await service.getByFlowId('item-A');
    expect(fakeApiService.getChangesByFlowId).toHaveBeenCalledWith('item-A');

    await service.getByPosition('item-A', 3);
    expect(fakeApiService.getChangeByPosition).toHaveBeenCalledWith(
      'item-A',
      3,
    );
  });

  it('writes and deletes through the ApiService', async () => {
    const c = change();
    await service.saveChange(c, { correlationId: 'cid-1' });
    expect(fakeApiService.upsertChange).toHaveBeenCalledWith(c, {
      correlationId: 'cid-1',
    });

    fakeApiService.getChangesByFlowId.mockResolvedValue([
      change(),
      change({ id: 'c2' }),
    ]);
    await service.deleteChangesForFlow('item-A');
    expect(fakeApiService.deleteChange).toHaveBeenCalledTimes(2);

    await service.deleteChangeForPosition('item-A', 3);
    expect(fakeApiService.deleteChangeByPosition).toHaveBeenCalledWith(
      'item-A',
      3,
      undefined,
    );

    fakeApiService.deleteChange.mockClear();
    fakeApiService.currentChanges = [change({ schId: 's9' })];
    await service.deleteChangesForSchedule('s9');
    expect(fakeApiService.deleteChange).toHaveBeenCalledTimes(1);

    await service.bulkUpsertChanges([c]);
    expect(fakeApiService.bulkUpsertChanges).toHaveBeenCalledWith(
      [c],
      undefined,
    );
  });

  it('implements the generic Repository interface over the same data', async () => {
    fakeApiService.currentChanges = [change()];

    expect(service.generateId()).toMatch(/^[a-z0-9]+_[a-z0-9]+$/);
    expect(service.generateChangeId()).toMatch(/^[a-z0-9]+_[a-z0-9]+$/);
    expect(await service.getAll()).toHaveLength(1);
    expect((await service.getById('change-1'))?.id).toBe('change-1');
    expect(await service.getById('missing')).toBeNull();

    await service.create(change());
    expect(fakeApiService.upsertChange).toHaveBeenCalledTimes(1);

    await service.update({ id: 'change-1', amt: 999 });
    expect(fakeApiService.upsertChange).toHaveBeenCalledTimes(2);
    const merged = fakeApiService.upsertChange.mock
      .calls[1][0] as FlowEventChange;
    expect(merged.amt).toBe(999);

    await service.delete('change-1');
    expect(fakeApiService.deleteChange).toHaveBeenCalledWith('change-1');

    expect(() => service.dispose()).not.toThrow();
  });
});

describe('reorderFlowEvent (planner drag/reorder)', () => {
  it('moving an event to the top persists a sort BEFORE the first event', async () => {
    const events = [
      flowEvent('item-A', 1),
      flowEvent('item-B', 2),
      flowEvent('item-C', 3),
    ];

    await service.reorderFlowEvent('item-C-0', 0, events);

    expect(fakeApiService.bulkUpsertChanges).toHaveBeenCalledTimes(1);
    const upserts = fakeApiService.bulkUpsertChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(upserts).toHaveLength(1);
    expect(upserts[0].itemId).toBe('item-C');
    expect(upserts[0].sort).toBe(0); // 1 (first) - 1.0 spacing
    expect(upserts[0].payOn).toBeInstanceOf(Date);
  });

  it('moving an event between two others persists the midpoint sort', async () => {
    const events = [
      flowEvent('item-A', 1),
      flowEvent('item-B', 2),
      flowEvent('item-C', 3),
    ];

    await service.reorderFlowEvent('item-A-0', 1, events);

    const upserts = fakeApiService.bulkUpsertChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(upserts).toHaveLength(1);
    expect(upserts[0].itemId).toBe('item-A');
    expect(upserts[0].sort).toBe(2.5); // between 2 and 3
  });

  it('does not cross an adjacent header BELOW when moving up (end of a date group)', async () => {
    const otherDay = new Date('2026-07-15T12:00:00.000Z');
    const header = {
      id: 'header-1',
      header: true,
      payOn: otherDay,
    } as unknown as GridFlowEvent;
    const events = [
      flowEvent('item-A', 1),
      header,
      flowEvent('item-B', 2, { payOn: otherDay, dueOn: otherDay }),
    ];

    // Drag item-B up to index 1 (directly above the header): the date anchor
    // must be item-A (above), never an event across the header.
    await service.reorderFlowEvent('item-B-0', 1, events);

    const upserts = fakeApiService.bulkUpsertChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(upserts).toHaveLength(1);
    expect(upserts[0].itemId).toBe('item-B');
    // payOn anchored to item-A's day, not item-B's original day.
    expect((upserts[0].payOn as Date).getDate()).toBe(DAY.getDate());
  });

  it('does not cross an adjacent header ABOVE when moving down (start of a date group)', async () => {
    const otherDay = new Date('2026-07-15T12:00:00.000Z');
    const header = {
      id: 'header-1',
      header: true,
      payOn: otherDay,
    } as unknown as GridFlowEvent;
    const events = [
      flowEvent('item-A', 1),
      header,
      flowEvent('item-B', 2, { payOn: otherDay, dueOn: otherDay }),
    ];

    // Drag item-A down to index 1 (directly below the header): the date
    // anchor must be item-B (below), never an event across the header.
    await service.reorderFlowEvent('item-A-0', 1, events);

    const upserts = fakeApiService.bulkUpsertChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(upserts).toHaveLength(1);
    expect(upserts[0].itemId).toBe('item-A');
    expect((upserts[0].payOn as Date).getDate()).toBe(otherDay.getDate());
  });

  it('keeps its own date when there is no other event to anchor to', async () => {
    const events = [flowEvent('item-A', 1)];

    await service.reorderFlowEvent('item-A-0', 0, events);

    const upserts = fakeApiService.bulkUpsertChanges.mock
      .calls[0][0] as FlowEventChange[];
    expect(upserts).toHaveLength(1);
    expect(upserts[0].sort).toBe(1); // only event in the list -> base sort
    expect((upserts[0].payOn as Date).getDate()).toBe(DAY.getDate());
  });

  it('swallows errors (optimistic update already applied) without upserting', async () => {
    await service.reorderFlowEvent('missing', 0, []);
    expect(fakeApiService.bulkUpsertChanges).not.toHaveBeenCalled();
  });
});
