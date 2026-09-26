/**
 * In-process HTTP tests for the shopping-list routes (no running server, no DB):
 * the Hono handlers run with auth/access-control and the repository + read
 * services stubbed via bun:test mock.module. Covers the wiring the DB-direct
 * integration tests do not: static-vs-param route ordering (the real risk -
 * /shopping-lists/autocomplete must NOT be captured as a list id), the 404
 * shapes, idempotent delete, and the 409 version-conflict mapping.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type {
  ListStoreComparison,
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
const forecast = mock(
  async (): Promise<ListBudgetForecast> => ({
    state: 'empty',
    cur: 'USD',
    total: 0,
    flows: [],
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
// Capture-then-delegate, spreading the FULL real barrel: mocking the barrel
// with a bare 3-key object write-through-corrupts the SOURCE modules'
// factory bindings for every later direct importer in the aggregate run
// (bun aliases a re-export to the source module's binding slot). The real
// bindings are captured as VALUES first; the three stubbed factories
// delegate back to the real ones once this file's tests finish.
const realReposBarrel = await import('../../repositories');
const realReposBarrelValues = { ...realReposBarrel };
let shoppingRouteMockActive = true;
afterAll(() => {
  shoppingRouteMockActive = false;
});
mock.module('../../repositories', () => ({
  ...realReposBarrelValues,
  createShoppingListRepository: (
    ...args: Parameters<
      typeof realReposBarrelValues.createShoppingListRepository
    >
  ) =>
    shoppingRouteMockActive
      ? (repo as unknown as ReturnType<
          typeof realReposBarrelValues.createShoppingListRepository
        >)
      : realReposBarrelValues.createShoppingListRepository(...args),
  createRecipeRepository: (
    ...args: Parameters<typeof realReposBarrelValues.createRecipeRepository>
  ) =>
    shoppingRouteMockActive
      ? (recipeRepo as unknown as ReturnType<
          typeof realReposBarrelValues.createRecipeRepository
        >)
      : realReposBarrelValues.createRecipeRepository(...args),
  createReceiptRepository: (
    ...args: Parameters<typeof realReposBarrelValues.createReceiptRepository>
  ) =>
    shoppingRouteMockActive
      ? (receiptRepo as unknown as ReturnType<
          typeof realReposBarrelValues.createReceiptRepository
        >)
      : realReposBarrelValues.createReceiptRepository(...args),
}));
mock.module('../../services/shopping/list-pricing.service', () => ({
  enrichShoppingListItems: enrich,
}));
// Capture-then-delegate for the same reason as the forecast mock below: these
// two modules are read for real by
// `services/shopping/__tests__/corrected-name-propagation.test.ts`, which sorts
// AFTER this file and would otherwise be handed these stubs and see no rows at
// all (D-034/D-035, D-078's tests found it).
const realAutocomplete = await import(
  '../../services/shopping/autocomplete.service'
);
const realGetAddItemSuggestions = realAutocomplete.getAddItemSuggestions;
mock.module('../../services/shopping/autocomplete.service', () => ({
  ...realAutocomplete,
  getAddItemSuggestions: (
    ...args: Parameters<typeof realGetAddItemSuggestions>
  ) =>
    shoppingRouteMockActive
      ? (suggest as unknown as typeof realGetAddItemSuggestions)(...args)
      : realGetAddItemSuggestions(...args),
}));
const realStoreComparison = await import(
  '../../services/shopping/store-comparison.service'
);
const realGetListStoreComparison = realStoreComparison.getListStoreComparison;
mock.module('../../services/shopping/store-comparison.service', () => ({
  ...realStoreComparison,
  getListStoreComparison: (
    ...args: Parameters<typeof realGetListStoreComparison>
  ) =>
    shoppingRouteMockActive
      ? (storeComparison as unknown as typeof realGetListStoreComparison)(
          ...args,
        )
      : realGetListStoreComparison(...args),
}));
// Capture-then-delegate (see changes-route.test.ts): bun's mock.module is
// process-global, so a bare permanent mock would shadow the real module for
// the whole aggregate run and starve later test files (the slice 2.1
// flow-repository-shopping-consumers tests) of the real implementation. The
// real function is captured as a VALUE first, and the mock delegates back to
// it once this file's tests finish.
const realListForecast = await import(
  '../../services/shopping/list-forecast.service'
);
const realComputeListBudgetForecast =
  realListForecast.computeListBudgetForecast;
mock.module('../../services/shopping/list-forecast.service', () => ({
  computeListBudgetForecast: (
    ...args: Parameters<typeof realComputeListBudgetForecast>
  ) =>
    shoppingRouteMockActive
      ? (forecast as unknown as typeof realComputeListBudgetForecast)(...args)
      : realComputeListBudgetForecast(...args),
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

  it('GET store-comparison passes the unchecked items and their quantities as the basket', async () => {
    repo.getListById.mockResolvedValueOnce({ id: 'l1', nm: 'Groceries' });
    repo.getItems.mockResolvedValueOnce([
      { id: 'i1', prod: 'milk', chk: false, qty: 3 },
      { id: 'i2', prod: 'eggs', chk: true, qty: 1 }, // checked -> excluded
      { id: 'i3', prod: null, chk: false, qty: 1 }, // unkeyed -> excluded
      { id: 'i4', prod: 'bread', chk: false }, // no quantity -> defaults to 1
    ]);
    const res = await app.request(`${B}/l1/store-comparison`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { state: string }).state).toBe('sparse');
    expect(storeComparison).toHaveBeenCalledTimes(1);
    expect((storeComparison.mock.calls[0] as unknown[])[2]).toEqual([
      { prod: 'milk', qty: 3 },
      { prod: 'bread', qty: 1 },
    ]);
  });

  it('GET store-comparison returns 404 when the list is absent', async () => {
    repo.getListById.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/l1/store-comparison`);
    expect(res.status).toBe(404);
    expect(storeComparison).not.toHaveBeenCalled();
  });

  it('GET budget-forecast returns the per-Flow forecast for the list', async () => {
    repo.getListById.mockResolvedValueOnce({ id: 'l1', nm: 'Groceries' });
    forecast.mockResolvedValueOnce({
      state: 'ready',
      cur: 'USD',
      total: 10000,
      flows: [
        { flowId: 'it1', nm: 'Groceries', typ: 'E', draw: 8000 },
        { flowId: 'it2', nm: 'Home', typ: 'E', draw: 2000 },
      ],
      mappedCount: 5,
      unmappedCount: 1,
      unpricedCount: 0,
    });
    const res = await app.request(`${B}/l1/budget-forecast`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ListBudgetForecast;
    expect(body.total).toBe(10000);
    expect(body.flows[0].flowId).toBe('it1');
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

/**
 * Slice 2.1 (Item -> Flow rename): the REAL computeListBudgetForecast (the
 * value captured above, immune to mock.module ordering) loads the budget
 * parents through createFlowRepository().findByBudgetId. Prototype spies
 * intercept the repository reads, so no DB is touched.
 */
describe('computeListBudgetForecast loads budget parents through the Flow repository', () => {
  it('threads pgUserId/budgetId into the RLS-checked flow read', async () => {
    const { FlowRepository } = await import(
      '../../repositories/flow.repository'
    );
    const { ShoppingListRepository } = await import(
      '../../repositories/shopping-list.repository'
    );
    const { ProductMappingRepository } = await import(
      '../../repositories/product-mapping.repository'
    );
    // spyOn comes from the static bun:test import above: under
    // `bun test --coverage` a dynamic `await import('bun:test')` resolves
    // without spyOn, which failed this test only in the gate's coverage run.

    const flowCalls: unknown[][] = [];
    const flowSpy = spyOn(
      FlowRepository.prototype,
      'findByBudgetId',
    ).mockImplementation(async (...args: unknown[]) => {
      flowCalls.push(args);
      return [] as never;
    });
    const listItemsSpy = spyOn(
      ShoppingListRepository.prototype,
      'getItems',
    ).mockResolvedValue([
      { id: 'sli-1', nm: 'Milk', prod: 'milk', qty: 1 },
    ] as never);
    const mappingsSpy = spyOn(
      ProductMappingRepository.prototype,
      'resolveForCanonicals',
    ).mockResolvedValue([] as never);

    // Let the delegating barrel factories hand out REAL repositories for
    // this test (the prototype spies intercept their reads).
    shoppingRouteMockActive = false;
    try {
      const result = await realComputeListBudgetForecast({
        pgUserId: PG_USER_ID,
        budgetId: 'b1',
        listId: 'l1',
        sql: (() => Promise.resolve([])) as never,
      });
      expect(flowCalls).toEqual([[PG_USER_ID, 'b1']]);
      expect(result.cur).toBe('USD');
      // No mappings + no flows -> everything unmapped, nothing drawn.
      expect(result.flows).toEqual([]);
    } finally {
      shoppingRouteMockActive = true;
      flowSpy.mockRestore();
      listItemsSpy.mockRestore();
      mappingsSpy.mockRestore();
    }
  });
});
