/**
 * Behavior tests for ApiFlowService (renamed from ApiItemService, slice 2.1):
 * the ApiService delegation surface for the budget parent (Flow) - streams,
 * lookups, save-create vs save-update, selection, drag reorder math, and the
 * account/category reference sweeps.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BehaviorSubject } from 'rxjs';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';

// Hoisted so the vi.mock factory can reference it; the rxjs subjects are
// attached right after imports evaluate (before any test runs).
const { fakeApiService } = vi.hoisted(() => ({
  fakeApiService: {
    flows$: null as unknown,
    selectedFlow$: null as unknown,
    loadFlows: vi.fn(async () => undefined),
    createFlow: vi.fn(async (flow: unknown) => flow),
    updateFlow: vi.fn(
      async (_id: string, _updates: unknown, _opts?: unknown) => undefined,
    ),
    deleteFlow: vi.fn(async (_id: string, _opts?: unknown) => undefined),
    selectFlow: vi.fn(),
  },
}));

const flows$ = new BehaviorSubject<Flow[] | null>(null);
fakeApiService.flows$ = flows$;
fakeApiService.selectedFlow$ = new BehaviorSubject<Flow | null>(null);

vi.mock('@/services/api/ApiService', () => ({
  ApiService: { getInstance: () => fakeApiService },
}));

import { ApiFlowService } from './ApiFlowService';

function flow(id: string, sort: number, overrides: Partial<Flow> = {}): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm: `Flow ${id}`,
    des: '',
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    sort,
    upd: '2026-07-10T12:00:00.000Z',
    sch: [],
    ...overrides,
  } as Flow;
}

describe('ApiFlowService (budget parent delegation surface)', () => {
  let service: ApiFlowService;

  beforeEach(() => {
    vi.clearAllMocks();
    flows$.next([flow('a', 100), flow('b', 200), flow('c', 300)]);
    service = new ApiFlowService();
  });

  it('exposes the ApiService streams under the Flow names', () => {
    expect(service.flows$).toBe(fakeApiService.flows$);
    expect(service.selectedFlow$).toBe(fakeApiService.selectedFlow$);
  });

  it('setBudgetId loads flows only when a budget is given', async () => {
    await service.setBudgetId('user-1', 'budget-1');
    expect(fakeApiService.loadFlows).toHaveBeenCalledTimes(1);
    await service.setBudgetId('user-1', null);
    expect(fakeApiService.loadFlows).toHaveBeenCalledTimes(1);
  });

  it('getFlows / getAll / getById read from the stream snapshot', async () => {
    expect((await service.getFlows()).map((f) => f.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect((await service.getAll()).map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect((await service.getById('b'))?.id).toBe('b');
    expect(await service.getById('nope')).toBeNull();
  });

  it('getByAccountId / getByCategoryId filter the snapshot', async () => {
    flows$.next([
      flow('a', 100, { act: 'acc-X' }),
      flow('b', 200, { cat: 'cat-Y' }),
    ]);
    expect((await service.getByAccountId('acc-X')).map((f) => f.id)).toEqual([
      'a',
    ]);
    expect((await service.getByCategoryId('cat-Y')).map((f) => f.id)).toEqual([
      'b',
    ]);
  });

  it('saveFlow creates when the flow has no id (and selects on request)', async () => {
    const created = flow('new-1', 400);
    fakeApiService.createFlow.mockResolvedValue(created);
    await service.saveFlow({ ...created, id: '' } as Flow, undefined, true);
    expect(fakeApiService.createFlow).toHaveBeenCalled();
    expect(fakeApiService.selectFlow).toHaveBeenCalledWith(created);
    expect(fakeApiService.updateFlow).not.toHaveBeenCalled();
  });

  it('saveFlow updates when the flow has an id', async () => {
    const existing = flow('a', 100, { nm: 'Renamed' });
    await service.saveFlow(existing);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith(
      'a',
      existing,
      undefined,
    );
    expect(fakeApiService.createFlow).not.toHaveBeenCalled();
  });

  it('saveFlow update with select re-selects the fresh stream snapshot', async () => {
    const existing = flow('b', 200, { nm: 'Fresh B' });
    flows$.next([flow('a', 100), existing, flow('c', 300)]);
    await service.saveFlow(existing, undefined, true);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith(
      'b',
      existing,
      undefined,
    );
    expect(fakeApiService.selectFlow).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b', nm: 'Fresh B' }),
    );
  });

  it('selectFlow resolves the id from the snapshot (null clears)', async () => {
    await service.selectFlow('b');
    expect(fakeApiService.selectFlow).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b' }),
    );
    await service.selectFlow(null);
    expect(fakeApiService.selectFlow).toHaveBeenLastCalledWith(null);
  });

  it('create / update / delete delegate to the Flow-named ApiService methods', async () => {
    const f = flow('a', 100);
    await service.create(f);
    expect(fakeApiService.createFlow).toHaveBeenCalledWith(f);
    await service.update({ id: 'a', nm: 'X' } as never);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith('a', {
      id: 'a',
      nm: 'X',
    });
    await service.delete('a', { correlationId: 'c1' });
    expect(fakeApiService.deleteFlow).toHaveBeenCalledWith('a', {
      correlationId: 'c1',
    });
  });

  it('reorder computes the neighbor-midpoint sort and updates only the dragged flow', async () => {
    // Move 'c' (sort 300) to position 0 -> half of the first sort (100 / 2).
    await service.reorder('c', 0);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith('c', { sort: 50 });

    // Move 'a' (sort 100) to the end -> last sort + 1.
    await service.reorder('a', 2);
    expect(fakeApiService.updateFlow).toHaveBeenLastCalledWith('a', {
      sort: 301,
    });

    // Move 'a' between 'b' and 'c' -> midpoint of the neighbors.
    await service.reorder('a', 1);
    expect(fakeApiService.updateFlow).toHaveBeenLastCalledWith('a', {
      sort: 250,
    });

    // No-op when the position does not change.
    fakeApiService.updateFlow.mockClear();
    await service.reorder('a', 0);
    expect(fakeApiService.updateFlow).not.toHaveBeenCalled();
  });

  it('updateAccountReferences re-points every flow on the old account', async () => {
    flows$.next([
      flow('a', 100, { act: 'acc-old' }),
      flow('b', 200, { act: 'acc-old' }),
      flow('c', 300, { act: 'acc-other' }),
    ]);
    await service.updateAccountReferences('acc-old', 'acc-new');
    expect(fakeApiService.updateFlow).toHaveBeenCalledTimes(2);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith('a', {
      act: 'acc-new',
    });
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith('b', {
      act: 'acc-new',
    });
  });

  it('updateCategoryReferences re-points every flow on the old category', async () => {
    flows$.next([
      flow('a', 100, { cat: 'cat-old' }),
      flow('b', 200, { cat: 'cat-other' }),
    ]);
    await service.updateCategoryReferences('cat-old', 'cat-new');
    expect(fakeApiService.updateFlow).toHaveBeenCalledTimes(1);
    expect(fakeApiService.updateFlow).toHaveBeenCalledWith('a', {
      cat: 'cat-new',
    });
  });

  it('getSelectedFlow reads the current selection synchronously; generateId is unique', () => {
    expect(service.getSelectedFlow()).toBeNull();
    expect(service.generateId()).not.toBe(service.generateId());
    service.dispose(); // no-op (singleton ApiService)
  });
});
