/**
 * In-process HTTP tests for the shopping-list routes (no running server, no DB):
 * the Hono handlers run with auth/access-control and the repository + read
 * services stubbed via bun:test mock.module. Covers the wiring the DB-direct
 * integration tests do not: static-vs-param route ordering (the real risk -
 * /shopping-lists/autocomplete must NOT be captured as a list id), the 404
 * shapes, idempotent delete, and the 409 version-conflict mapping.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type {
  ListStoreComparison,
  ReplenishResult,
  ListBudgetForecast,
} from '@my-eb-app/shared/schemas/budget-tracker';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3457';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

// Controllable holders so each test drives a branch.
const repo = {
  getLists: mock(async () => [] as unknown[]),
  getListById: mock(async () => null as unknown),
  getItems: mock(async () => [] as unknown[]),
  createList: mock(async () => null as unknown),
  updateList: mock(async () => null as unknown),
  deleteList: mock(async () => true),
  addItem: mock(async () => null as unknown),
  updateItem: mock(async () => null as unknown),
  deleteItem: mock(async () => true),
  getCloseoutSummary: mock(async () => null as unknown),
  materializeEntries: mock(async () => [] as unknown),
};
const recipeRepo = { getIngredients: mock(async () => [] as unknown[]) };
const receiptRepo = { getLineItems: mock(async () => [] as unknown[]) };
const enrich = mock(async () => ({
  items: [] as unknown[],
  basket: { total: 0, pricedCount: 0, unpricedCount: 0, cur: 'USD' },
}));
const suggest = mock(async () => [] as unknown[]);
const storeComparison = mock(
  async (): Promise<ListStoreComparison> => ({
    state: 'sparse',
    cur: 'USD',
    basketCount: 0,
    pricedCount: 0,
    cheapestStore: null,
    cheapestStoreTotal: 0,
    cheapestStoreCoverage: 0,
    splitTotal: 0,
    savedBySplitting: 0,
    perItem: [],
    stores: [],
  }),
);
const replenish = mock(
  async (): Promise<ReplenishResult> => ({ state: 'empty', items: [] }),
);
const forecast = mock(
  async (): Promise<ListBudgetForecast> => ({
    state: 'empty',
    cur: 'USD',
    total: 0,
    items: [],
    mappedCount: 0,
    unmappedCount: 0,
    unpricedCount: 0,
  }),
);

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('pgUserId', PG_USER_ID);
    c.set('budgetId', c.req.param('budgetId'));
    await next();
  },
}));
mock.module('../../repositories', () => ({
  createShoppingListRepository: () => repo,
  createRecipeRepository: () => recipeRepo,
  createReceiptRepository: () => receiptRepo,
}));
mock.module('../../services/shopping/list-pricing.service', () => ({
  enrichShoppingListItems: enrich,
}));
mock.module('../../services/shopping/autocomplete.service', () => ({
  getAddItemSuggestions: suggest,
  AUTOCOMPLETE_DEFAULT_LIMIT: 8,
}));
mock.module('../../services/shopping/store-comparison.service', () => ({
  getListStoreComparison: storeComparison,
}));
mock.module('../../services/shopping/replenish.service', () => ({
  getReplenishSuggestions: replenish,
}));
mock.module('../../services/shopping/list-forecast.service', () => ({
  computeListBudgetForecast: forecast,
}));

const { default: shoppingListsApp } = await import('../shopping-lists');
const { VersionConflictError } = await import(
  '../../errors/version-conflict.error'
);
const { isVersionConflictError } = await import(
  '../../errors/version-conflict.error'
);
const { AssigneeNotMemberError } = await import(
  '../../errors/shopping-list.errors'
);

// Wrap with the same onError mapping index.ts applies, so the 409 path is real.
const app = new Hono();
app.onError((err, c) => {
  if (isVersionConflictError(err)) {
    return c.json(
      {
        error: err.message,
        code: err.code,
        currentVersion: err.currentVersion,
        currentData: err.currentData,
      },
      409,
    );
  }
  return c.json({ error: 'unhandled' }, 500);
});
app.route('/api', shoppingListsApp);

const B = '/api/budgets/b1/shopping-lists';
const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  Object.values(repo).forEach((m) => m.mockClear());
  enrich.mockClear();
  suggest.mockClear();
  storeComparison.mockClear();
  replenish.mockClear();
  forecast.mockClear();
  recipeRepo.getIngredients.mockClear();
  receiptRepo.getLineItems.mockClear();
  repo.getListById.mockResolvedValue(null);
  repo.createList.mockResolvedValue(null);
  repo.updateItem.mockResolvedValue(null);
  repo.addItem.mockResolvedValue(null);
  repo.materializeEntries.mockResolvedValue([]);
  recipeRepo.getIngredients.mockResolvedValue([]);
  receiptRepo.getLineItems.mockResolvedValue([]);
});

describe('shopping-lists route wiring', () => {
  it('routes /shopping-lists/autocomplete to the autocomplete handler, not :listId', async () => {
    suggest.mockResolvedValueOnce([{ prod: 'milk', nm: 'milk', freq: 3 }]);
    const res = await app.request(`${B}/autocomplete?q=mi`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      suggestions: [{ prod: 'milk', nm: 'milk', freq: 3 }],
    });
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(repo.getListById).not.toHaveBeenCalled(); // 'autocomplete' was not a list id
  });

  it('GET detail returns 404 when the list is absent', async () => {
    repo.getListById.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/l1`);
    expect(res.status).toBe(404);
  });

  it('GET detail includes the close-out summary when present', async () => {
    repo.getListById.mockResolvedValueOnce({ id: 'l1', nm: 'Groceries' });
    repo.getItems.mockResolvedValueOnce([]);
    enrich.mockResolvedValueOnce({
      items: [],
      basket: { total: 0, pricedCount: 0, unpricedCount: 0, cur: 'USD' },
    });
    repo.getCloseoutSummary.mockResolvedValueOnce({
      receiptId: 'r1',
      matchedCount: 2,
      plannedTotal: 600,
      actualTotal: 590,
      cur: 'USD',
      at: new Date('2026-06-21T00:00:00Z'),
    });
    const res = await app.request(`${B}/l1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { closeout?: { matchedCount: number } };
    expect(body.closeout?.matchedCount).toBe(2);
  });

  it('GET store-comparison passes the unchecked-item canonicals as the basket', async () => {
    repo.getListById.mockResolvedValueOnce({ id: 'l1', nm: 'Groceries' });
    repo.getItems.mockResolvedValueOnce([
      { id: 'i1', prod: 'milk', chk: false },
      { id: 'i2', prod: 'eggs', chk: true }, // checked -> excluded from basket
      { id: 'i3', prod: null, chk: false }, // unkeyed -> excluded
    ]);
    const res = await app.request(`${B}/l1/store-comparison`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { state: string }).state).toBe('sparse');
    expect(storeComparison).toHaveBeenCalledTimes(1);
    expect((storeComparison.mock.calls[0] as unknown[])[2]).toEqual(['milk']);
  });

  it('GET store-comparison returns 404 when the list is absent', async () => {
    repo.getListById.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/l1/store-comparison`);
    expect(res.status).toBe(404);
    expect(storeComparison).not.toHaveBeenCalled();
  });

  it('GET replenish routes to the replenish service (not :listId)', async () => {
    replenish.mockResolvedValueOnce({
      state: 'ready',
      items: [
        {
          prod: 'bread',
          nm: 'Bread',
          unit: null,
          lastDate: '2026-06-07',
          cadenceDays: 7,
          daysSince: 14,
          overdueDays: 7,
        },
      ],
    });
    const res = await app.request(`${B}/l1/replenish`);
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { items: Array<{ prod: string }> }).items[0].prod,
    ).toBe('bread');
    expect(replenish).toHaveBeenCalledTimes(1);
  });

  it('GET budget-forecast returns the per-Item forecast for the list', async () => {
    repo.getListById.mockResolvedValueOnce({ id: 'l1', nm: 'Groceries' });
    forecast.mockResolvedValueOnce({
      state: 'ready',
      cur: 'USD',
      total: 10000,
      items: [
        { itemId: 'it1', nm: 'Groceries', typ: 'E', trk: true, draw: 8000 },
        { itemId: 'it2', nm: 'Home', typ: 'E', trk: false, draw: 2000 },
      ],
      mappedCount: 5,
      unmappedCount: 1,
      unpricedCount: 0,
    });
    const res = await app.request(`${B}/l1/budget-forecast`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ListBudgetForecast;
    expect(body.total).toBe(10000);
    expect(body.items[0].itemId).toBe('it1');
    // the listId reaches the service
    expect(
      (forecast.mock.calls[0] as Array<{ listId: string }>)[0].listId,
    ).toBe('l1');
  });

  it('GET budget-forecast returns 404 when the list is absent', async () => {
    repo.getListById.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/l1/budget-forecast`);
    expect(res.status).toBe(404);
    expect(forecast).not.toHaveBeenCalled();
  });

  it('GET detail returns { list, items, basket } when present', async () => {
    const list = { id: 'l1', nm: 'Groceries' };
    repo.getListById.mockResolvedValueOnce(list);
    repo.getItems.mockResolvedValueOnce([{ id: 'i1' }]);
    enrich.mockResolvedValueOnce({
      items: [{ id: 'i1', estSource: 'none' }],
      basket: { total: 0, pricedCount: 0, unpricedCount: 1, cur: 'USD' },
    });
    const res = await app.request(`${B}/l1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { list: unknown; basket: unknown };
    expect(body.list).toEqual(list);
    expect(body.basket).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 1,
      cur: 'USD',
    });
  });

  it('POST create returns 201 on success and 404 when access yields no row', async () => {
    repo.createList.mockResolvedValueOnce({ id: 'l9', nm: 'New' });
    const ok = await app.request(B, json({ nm: 'New' }));
    expect(ok.status).toBe(201);

    repo.createList.mockResolvedValueOnce(null);
    const denied = await app.request(B, json({ nm: 'New' }));
    expect(denied.status).toBe(404);
  });

  it('POST create rejects an invalid body with 400 (Zod)', async () => {
    const res = await app.request(B, json({ nm: '' })); // min(1)
    expect(res.status).toBe(400);
  });

  it('POST item to a missing list returns 404', async () => {
    repo.addItem.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/l1/items`, json({ nm: 'milk' }));
    expect(res.status).toBe(404);
  });

  it('DELETE list is idempotent: always { success: true }', async () => {
    repo.deleteList.mockResolvedValueOnce(false); // already gone
    const res = await app.request(`${B}/l1`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it('PUT item maps a VersionConflictError to 409 with currentVersion/currentData', async () => {
    repo.updateItem.mockImplementationOnce(() => {
      throw new VersionConflictError('stale', 7, { id: 'i1', ver: 7 });
    });
    const res = await app.request(`${B}/l1/items/i1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chk: true, ver: 1 }),
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { currentVersion: number };
    expect(body.currentVersion).toBe(7);
  });

  it('PUT item maps an AssigneeNotMemberError to 403 (not 500/404)', async () => {
    repo.updateItem.mockImplementationOnce(() => {
      throw new AssigneeNotMemberError();
    });
    const res = await app.request(`${B}/l1/items/i1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asgn: 'not-a-member', ver: 1 }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()) as { error: string }).toEqual({
      error: 'You can only assign an item to a member of this budget.',
    });
  });

  it('POST item maps an AssigneeNotMemberError to 403 (not 500)', async () => {
    repo.addItem.mockImplementationOnce(() => {
      throw new AssigneeNotMemberError();
    });
    const res = await app.request(
      `${B}/l1/items`,
      json({ nm: 'milk', asgn: 'not-a-member' }),
    );
    expect(res.status).toBe(403);
  });

  // --- materialize (drag-and-drop, D16) ---

  it('POST add-recipes fetches each recipe and materializes, returns 201 { items }', async () => {
    recipeRepo.getIngredients.mockResolvedValue([
      { nm: 'milk', qty: 1, taxonomyVer: 1 },
    ]);
    repo.materializeEntries.mockResolvedValueOnce([{ id: 'i1', nm: 'milk' }]);
    const res = await app.request(
      `${B}/l1/add-recipes`,
      json({ recipes: [{ recipeId: 'r1', scale: 2 }] }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ items: [{ id: 'i1', nm: 'milk' }] });
    expect(recipeRepo.getIngredients).toHaveBeenCalledTimes(1);
    expect(repo.materializeEntries).toHaveBeenCalledTimes(1);
  });

  it('POST add-recipes returns 404 when the list is absent', async () => {
    repo.materializeEntries.mockResolvedValueOnce(null);
    const res = await app.request(
      `${B}/l1/add-recipes`,
      json({ recipes: [{ recipeId: 'r1' }] }),
    );
    expect(res.status).toBe(404);
  });

  it('POST add-recipes rejects an empty recipe list with 400 (Zod)', async () => {
    const res = await app.request(`${B}/l1/add-recipes`, json({ recipes: [] }));
    expect(res.status).toBe(400);
    expect(repo.materializeEntries).not.toHaveBeenCalled();
  });

  it('POST add-recipes maps a repo error to 500', async () => {
    recipeRepo.getIngredients.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(
      `${B}/l1/add-recipes`,
      json({ recipes: [{ recipeId: 'r1' }] }),
    );
    expect(res.status).toBe(500);
  });

  it('POST add-receipts fetches each receipt and materializes, returns 201', async () => {
    receiptRepo.getLineItems.mockResolvedValue([
      {
        line: 1,
        raw: 'MILK',
        nm: 'milk',
        tot: 100,
        disc: false,
        taxonomyVer: 1,
      },
    ]);
    repo.materializeEntries.mockResolvedValueOnce([{ id: 'i1', nm: 'milk' }]);
    const res = await app.request(
      `${B}/l1/add-receipts`,
      json({ receiptIds: ['rc1'] }),
    );
    expect(res.status).toBe(201);
    expect(receiptRepo.getLineItems).toHaveBeenCalledTimes(1);
    expect(repo.materializeEntries).toHaveBeenCalledTimes(1);
  });

  it('POST add-receipts returns 404 when the list is absent', async () => {
    repo.materializeEntries.mockResolvedValueOnce(null);
    const res = await app.request(
      `${B}/l1/add-receipts`,
      json({ receiptIds: ['rc1'] }),
    );
    expect(res.status).toBe(404);
  });

  it('POST add-receipts rejects an empty receipt list with 400 (Zod)', async () => {
    const res = await app.request(
      `${B}/l1/add-receipts`,
      json({ receiptIds: [] }),
    );
    expect(res.status).toBe(400);
    expect(repo.materializeEntries).not.toHaveBeenCalled();
  });

  it('POST add-receipts maps a repo error to 500', async () => {
    receiptRepo.getLineItems.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(
      `${B}/l1/add-receipts`,
      json({ receiptIds: ['rc1'] }),
    );
    expect(res.status).toBe(500);
  });
});
