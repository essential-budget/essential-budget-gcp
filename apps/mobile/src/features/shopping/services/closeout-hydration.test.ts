/**
 * The close-out summary must survive the trip from the detail response to the
 * store, because the store REBUILDS the detail object rather than passing the
 * server's through.
 *
 * This is a regression guard, not a hypothetical: `hydrateDetail` used to emit
 * `{ list, items, basket }` and drop the `closeout` the server sends alongside
 * them (`routes/shopping-lists.ts` GET detail), so `detail.closeout` was
 * permanently undefined and `ShoppingListDetailPage`'s banner guard could never
 * be true. The banner had shipped, been screenshotted as blocked, and documented
 * as visible, while being unreachable.
 *
 * Drives the REAL service + store; only ApiClient and the SSE transport are
 * mocked, so `getDetail` runs its real hydration path.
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
import type {
  CloseoutSummary,
  EnrichedShoppingListItem,
  ShoppingList,
  ShoppingListDetail,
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
    itemCount: 1,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
  };
}

function item(id: string): EnrichedShoppingListItem {
  return {
    id,
    listId: LIST_ID,
    bgt: BUDGET,
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: true,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
  };
}

/** The documented fixture: 6 items, planned $40.18, paid $42.93. */
const closeout: CloseoutSummary = {
  receiptId: 'receipt-1',
  matchedCount: 6,
  plannedTotal: 4018,
  actualTotal: 4293,
  cur: 'USD',
  at: new Date(),
};

function detailResponse(over: Partial<ShoppingListDetail> = {}) {
  return {
    list: list(),
    items: [item('a')],
    basket: { total: 0, pricedCount: 0, unpricedCount: 1, cur: 'USD' },
    ...over,
  };
}

describe('close-out summary reaches the store detail', () => {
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

    svc = ShoppingListApiService.getInstance();
    store = ShoppingListStore.getInstance();
    store.openList(LIST_ID);
  });

  it('getDetail publishes the close-out the server sent', async () => {
    mockRequest.mockResolvedValue(detailResponse({ closeout }));

    await svc.getDetail(BUDGET, LIST_ID);

    expect(store.currentDetail?.closeout).toEqual(closeout);
  });

  it('leaves closeout undefined when the server sends none', async () => {
    mockRequest.mockResolvedValue(detailResponse());

    await svc.getDetail(BUDGET, LIST_ID);

    expect(store.currentDetail).not.toBeNull();
    expect(store.currentDetail?.closeout).toBeUndefined();
  });

  it('clears a stale close-out when a later refetch no longer carries one', async () => {
    mockRequest.mockResolvedValueOnce(detailResponse({ closeout }));
    await svc.getDetail(BUDGET, LIST_ID);
    expect(store.currentDetail?.closeout).toEqual(closeout);

    // The summary is rebuilt from each snapshot, never carried forward: once the
    // server stops sending it the banner must go, not linger.
    mockRequest.mockResolvedValueOnce(detailResponse());
    await svc.getDetail(BUDGET, LIST_ID);

    expect(store.currentDetail?.closeout).toBeUndefined();
  });

  it('keeps the close-out across an optimistic item change', async () => {
    mockRequest.mockResolvedValue(detailResponse({ closeout }));
    await svc.getDetail(BUDGET, LIST_ID);

    mockRequest.mockResolvedValue({ success: true });
    await svc.deleteItem(BUDGET, LIST_ID, 'a');

    // Item ops re-publish the detail; they must not drop the banner either.
    expect(store.currentDetail?.closeout).toEqual(closeout);
  });
});
