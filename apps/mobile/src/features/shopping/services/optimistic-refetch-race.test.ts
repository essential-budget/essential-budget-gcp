/**
 * The shopping-list analog of `optimistic-delete-refetch-race.test.ts` (D15,
 * plan section 11.1). Same guarantee, same failure mode: a committed optimistic
 * change must survive a STALE refetch (a pre-commit server snapshot landing from
 * a bootstrap / reconnect / collaborator refresh), and be reverted ONLY when the
 * HTTP request itself fails.
 *
 * These drive the REAL optimistic paths (`shoppingListApiService.{deleteItem,
 * updateItem,addItem}`), the REAL refetch primitive (`store.hydrateDetail`,
 * which every refetch sink calls), and the REAL undo clear. Only ApiClient and
 * the SSE transport are mocked, so the mutations "commit" without a network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
import type {
  ShoppingList,
  ShoppingListItem,
  EnrichedShoppingListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';
const LIST_ID = 'list-1';

function list(): ShoppingList {
  return {
    id: LIST_ID,
    bgt: BUDGET,
    nm: 'Groceries',
    arch: false,
    sort: 0,
    itemCount: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
  };
}

function item(
  id: string,
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem {
  return {
    id,
    listId: LIST_ID,
    bgt: BUDGET,
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
    ...over,
  };
}

/** What the POST/PUT returns: the stored (price-free) row. */
function stored(
  id: string,
  over: Partial<ShoppingListItem> = {},
): ShoppingListItem {
  return {
    id,
    listId: LIST_ID,
    bgt: BUDGET,
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    ...over,
  };
}

function items(store: ShoppingListStore): EnrichedShoppingListItem[] {
  return store.currentDetail?.items ?? [];
}
function ids(store: ShoppingListStore): string[] {
  return items(store).map((i) => i.id);
}

describe('shopping list refetch-reconciliation guard (D15)', () => {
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
    store.openList(LIST_ID);
    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a stale refetch must not resurrect an optimistically-deleted item', async () => {
    await svc.deleteItem(BUDGET, LIST_ID, 'a');
    expect(ids(store)).toEqual(['b']); // disappeared

    // A bootstrap / reconnect refetch resolves with the PRE-delete snapshot.
    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');

    expect(ids(store)).toEqual(['b']); // stays deleted
  });

  it('respects the server once it reflects the delete (guard self-clears)', async () => {
    await svc.deleteItem(BUDGET, LIST_ID, 'a');

    // Server caught up (no 'a') -> confirms + clears the guard.
    store.hydrateDetail(BUDGET, list(), [item('b')], 'USD');
    expect(ids(store)).toEqual(['b']);

    // A later refetch where 'a' exists again is now respected (not pinned).
    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
    expect(ids(store)).toEqual(['a', 'b']);
  });

  it('undo clears the guard so a refetch can restore the item', async () => {
    await svc.deleteItem(BUDGET, LIST_ID, 'a');
    expect(ids(store)).toEqual(['b']);

    store.clearItemOp('a'); // undo reverses the delete

    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
    expect(ids(store)).toEqual(['a', 'b']);
  });

  it('a failed delete rolls back and stops protecting the position', async () => {
    mockRequest.mockRejectedValueOnce(new Error('boom'));
    await expect(svc.deleteItem(BUDGET, LIST_ID, 'a')).rejects.toThrow('boom');

    // Rollback restored 'a'; a refetch must not re-apply the delete.
    expect(ids(store)).toEqual(['a', 'b']);
    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
    expect(ids(store)).toEqual(['a', 'b']);
  });

  it('protects an optimistic check-off from a stale refetch', async () => {
    mockRequest.mockResolvedValueOnce(stored('a', { chk: true }));
    await svc.updateItem(BUDGET, LIST_ID, 'a', { chk: true });
    expect(items(store).find((i) => i.id === 'a')!.chk).toBe(true);

    // Stale refetch with the unchecked snapshot must not un-check it.
    store.hydrateDetail(
      BUDGET,
      list(),
      [item('a', { chk: false }), item('b')],
      'USD',
    );
    expect(items(store).find((i) => i.id === 'a')!.chk).toBe(true);
  });

  it('a failed check-off rolls back and stops protecting', async () => {
    mockRequest.mockRejectedValueOnce(new Error('nope'));
    await expect(
      svc.updateItem(BUDGET, LIST_ID, 'a', { chk: true }),
    ).rejects.toThrow('nope');

    expect(items(store).find((i) => i.id === 'a')!.chk).toBe(false);
    store.hydrateDetail(
      BUDGET,
      list(),
      [item('a', { chk: false }), item('b')],
      'USD',
    );
    expect(items(store).find((i) => i.id === 'a')!.chk).toBe(false);
  });

  it('an optimistic add survives a stale refetch that predates it', async () => {
    mockRequest.mockResolvedValueOnce(stored('real-1', { nm: 'milk' }));
    await svc.addItem(BUDGET, LIST_ID, { nm: 'milk' });
    expect(ids(store)).toContain('real-1');

    // Stale refetch missing the new row must not drop it.
    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
    expect(ids(store)).toContain('real-1');

    // Server catches up -> guard clears, row priced by the snapshot.
    store.hydrateDetail(
      BUDGET,
      list(),
      [item('a'), item('b'), item('real-1', { nm: 'milk' })],
      'USD',
    );
    expect(ids(store)).toEqual(['a', 'b', 'real-1']);
  });

  it('a failed add rolls back the optimistic row and re-throws', async () => {
    mockRequest.mockRejectedValueOnce(new Error('add failed'));
    await expect(svc.addItem(BUDGET, LIST_ID, { nm: 'milk' })).rejects.toThrow(
      'add failed',
    );
    expect(ids(store)).toEqual(['a', 'b']); // temp removed
  });

  it('stops protecting after the TTL so the server wins in steady state', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-20T00:00:00Z'));
    await svc.deleteItem(BUDGET, LIST_ID, 'a');
    expect(ids(store)).toEqual(['b']);

    vi.advanceTimersByTime(16_000); // past OPTIMISTIC_OP_TTL_MS (15s)

    store.hydrateDetail(BUDGET, list(), [item('a'), item('b')], 'USD');
    expect(ids(store)).toEqual(['a', 'b']); // TTL expired -> server wins
  });

  it('derives the basket from items: an optimistic delete drops its line', async () => {
    store.hydrateDetail(
      BUDGET,
      list(),
      [
        item('a', { estSource: 'personal', estUnitPrice: 300, lineTotal: 300 }),
        item('b', { estSource: 'personal', estUnitPrice: 200, lineTotal: 200 }),
      ],
      'USD',
    );
    expect(store.currentDetail!.basket).toEqual({
      total: 500,
      pricedCount: 2,
      unpricedCount: 0,
      cur: 'USD',
    });

    await svc.deleteItem(BUDGET, LIST_ID, 'a');
    expect(store.currentDetail!.basket).toEqual({
      total: 200,
      pricedCount: 1,
      unpricedCount: 0,
      cur: 'USD',
    });
  });
});
