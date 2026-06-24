/**
 * D15 guard for LIST-level optimistic ops (create / delete / archive-rename via
 * patch), the sibling of optimistic-refetch-race.test.ts which covers item ops.
 * Archive, rename, and reorder all flow through updateList -> optimisticPatchList,
 * so a stale refetch must not revert them; create/delete must survive too. Drives
 * the REAL service paths; only ApiClient + the SSE transport are mocked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(() => () => {}) },
}));

import { ShoppingListStore } from './ShoppingListStore';
import { ShoppingListApiService } from './ShoppingListApiService';
import type { ShoppingList } from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';

function makeList(id: string, over: Partial<ShoppingList> = {}): ShoppingList {
  return {
    id,
    bgt: BUDGET,
    nm: id,
    arch: false,
    sort: 0,
    itemCount: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    ...over,
  };
}

function ids(store: ShoppingListStore): string[] {
  return (store.currentLists ?? []).map((l) => l.id);
}
function byId(store: ShoppingListStore, id: string): ShoppingList | undefined {
  return (store.currentLists ?? []).find((l) => l.id === id);
}

describe('shopping list LIST-op D15 guard', () => {
  let store: ShoppingListStore;
  let svc: ShoppingListApiService;

  beforeEach(() => {
    (
      ShoppingListStore as unknown as { instance?: ShoppingListStore }
    ).instance = undefined;
    (
      ShoppingListApiService as unknown as { instance?: ShoppingListApiService }
    ).instance = undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true });

    svc = ShoppingListApiService.getInstance();
    store = ShoppingListStore.getInstance();
    store.hydrateLists(BUDGET, [makeList('a'), makeList('b')]);
  });

  it('a stale refetch must not resurrect an optimistically-deleted list', async () => {
    await svc.deleteList(BUDGET, 'a');
    expect(ids(store)).toEqual(['b']);

    store.hydrateLists(BUDGET, [makeList('a'), makeList('b')]); // pre-delete snapshot
    expect(ids(store)).toEqual(['b']); // stays deleted
  });

  it('a stale refetch must not revert an optimistic archive', async () => {
    mockRequest.mockResolvedValueOnce(makeList('a', { arch: true, ver: 2 }));
    await svc.updateList(BUDGET, 'a', { arch: true, ver: 1 });
    expect(byId(store, 'a')!.arch).toBe(true);

    store.hydrateLists(BUDGET, [makeList('a', { arch: false }), makeList('b')]);
    expect(byId(store, 'a')!.arch).toBe(true); // archive survives the stale refetch
  });

  it('an optimistic create survives a stale refetch predating it', async () => {
    mockRequest.mockResolvedValueOnce(makeList('real-1', { nm: 'Groceries' }));
    await svc.createList(BUDGET, { nm: 'Groceries' });
    expect(ids(store)).toContain('real-1');

    store.hydrateLists(BUDGET, [makeList('a'), makeList('b')]); // missing the new list
    expect(ids(store)).toContain('real-1');

    store.hydrateLists(BUDGET, [
      makeList('a'),
      makeList('b'),
      makeList('real-1'),
    ]);
    expect(ids(store)).toEqual(['a', 'b', 'real-1']); // server caught up -> guard clears
  });

  it('a failed archive rolls back and stops protecting', async () => {
    mockRequest.mockRejectedValueOnce(new Error('nope'));
    await expect(
      svc.updateList(BUDGET, 'a', { arch: true, ver: 1 }),
    ).rejects.toThrow('nope');

    expect(byId(store, 'a')!.arch).toBe(false); // rolled back
    store.hydrateLists(BUDGET, [makeList('a', { arch: false }), makeList('b')]);
    expect(byId(store, 'a')!.arch).toBe(false);
  });
});
