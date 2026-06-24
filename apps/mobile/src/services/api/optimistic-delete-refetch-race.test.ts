/**
 * Guard for the "delete an event, it disappears then reappears" bug (Phase 1).
 *
 * Proven in Phase 0: the reappear is NOT an SSE rollback. `deleteItemEventAtomic`
 * applies the optimistic delete by adding the position to the schedule's `del`
 * array and only rolls back on HTTP *failure*; the delete returns 200, so it is
 * never rolled back. The event came back because a refetch overwrote the
 * optimistic delete with a pre-commit server snapshot (an in-flight login
 * bootstrap, or the SSE-reconnect refresh) via `setItems`, with no
 * reconciliation.
 *
 * The fix: refetch sinks call `EntityStateStore.hydrateServerItems()`, which
 * re-applies still-pending optimistic resolve/delete ops the snapshot is missing
 * and self-clears once the server reflects them (or after a TTL).
 *
 * These tests drive the REAL optimistic paths (deleteItemEventAtomic /
 * resolveItemEventAtomic), the REAL refetch primitive (hydrateServerItems, which
 * is what hydrateBudgetBootstrap and loadItems now call), and the REAL undo
 * clear. Only ApiClient is mocked so mutations "commit" without the network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));

import { EntityStateStore } from './EntityStateStore';
import { ItemApiService } from './entities/ItemApiService';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

const ITEM_ID = 'item-1';
const SCH_ID = 'sch-1';
const POS = 3;

function serverItem(del: number[] = [], res: number[] = []): Item {
  return { id: ITEM_ID, sch: [{ id: SCH_ID, del, res }] } as unknown as Item;
}

function positions(store: EntityStateStore, type: 'del' | 'res'): number[] {
  const item = (store.currentItems ?? []).find((i) => i.id === ITEM_ID);
  return item?.sch?.find((s) => s.id === SCH_ID)?.[type] ?? [];
}

const itemEvent = {
  item: { id: ITEM_ID },
  schId: SCH_ID,
  pos: POS,
} as unknown as ItemEvent;

describe('refetch reconciliation guard (optimistic delete/resolve vs refetch)', () => {
  let store: EntityStateStore;
  let itemApi: ItemApiService;

  beforeEach(() => {
    (EntityStateStore as unknown as { instance?: EntityStateStore }).instance =
      undefined;
    (ItemApiService as unknown as { instance?: ItemApiService }).instance =
      undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true, historyId: 'history-1' });

    store = EntityStateStore.getInstance();
    store.budgetId = 'budget-1';
    store.setItems([serverItem()]);
    itemApi = ItemApiService.getInstance();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a stale refetch must not resurrect an optimistically-deleted event', async () => {
    await itemApi.deleteItemEventAtomic(itemEvent);
    expect(positions(store, 'del')).toContain(POS); // disappeared

    // In-flight bootstrap / reconnect refetch resolves with the PRE-delete
    // snapshot. This is what hydrateBudgetBootstrap / loadItems now call.
    store.hydrateServerItems([serverItem(/* del: [] */)]);

    expect(positions(store, 'del')).toContain(POS); // stays deleted
  });

  it('respects the server once it reflects the delete (guard self-clears, so undo still works)', async () => {
    await itemApi.deleteItemEventAtomic(itemEvent);

    // A refetch where the server HAS caught up confirms and clears the guard.
    store.hydrateServerItems([serverItem([POS])]);
    expect(positions(store, 'del')).toContain(POS);

    // A later refetch dropping the delete (e.g. undone elsewhere) is now
    // respected - the guard does not pin it forever.
    store.hydrateServerItems([serverItem(/* del: [] */)]);
    expect(positions(store, 'del')).not.toContain(POS);
  });

  it('undo clears the guard so a refetch can remove the delete', async () => {
    await itemApi.deleteItemEventAtomic(itemEvent);
    expect(positions(store, 'del')).toContain(POS);

    // Undo reverses the delete (BudgetTrackerService.undoHistoryItem ->
    // ApiService.clearOptimisticPositionOp -> store).
    store.clearOptimisticPositionOp(ITEM_ID, SCH_ID, POS);

    store.hydrateServerItems([serverItem(/* del: [] */)]);
    expect(positions(store, 'del')).not.toContain(POS);
  });

  it('a failed delete rolls back and stops protecting the position', async () => {
    mockRequest.mockRejectedValueOnce(new Error('boom'));
    await expect(itemApi.deleteItemEventAtomic(itemEvent)).rejects.toThrow();

    // Rollback restored the event; a refetch must not re-add the delete.
    store.hydrateServerItems([serverItem(/* del: [] */)]);
    expect(positions(store, 'del')).not.toContain(POS);
  });

  it('protects an optimistic resolve from a stale refetch too', async () => {
    await itemApi.resolveItemEventAtomic(itemEvent, 'R');
    expect(positions(store, 'res')).toContain(POS);

    store.hydrateServerItems([serverItem(/* res: [] */)]);
    expect(positions(store, 'res')).toContain(POS);
  });

  it('stops protecting after the TTL so the server wins in steady state', () => {
    vi.useFakeTimers();
    store.registerOptimisticPositionOp(ITEM_ID, SCH_ID, POS, 'del');

    vi.advanceTimersByTime(16_000); // past OPTIMISTIC_POSITION_TTL_MS (15s)

    store.hydrateServerItems([serverItem(/* del: [] */)]);
    expect(positions(store, 'del')).not.toContain(POS);
  });
});
