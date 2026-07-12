/**
 * In-process HTTP tests for the flow-event-change routes (no running server,
 * no DB): the Hono handlers run with auth/access-control and the repository
 * stubbed via bun:test mock.module. Written with the Item -> Flow rename
 * (slice 1.3): the ROUTE PATHS (/budgets/:budgetId/changes,
 * /budgets/:budgetId/flows/... since slice 5.1); only the
 * repository the handlers delegate to is Flow-named. Locks the handler ->
 * repository wiring: pgUserId + budgetId threading, public-path branching,
 * validation shapes (400s), 404s, and the txs-vs-no-txs upsert split.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// bun's mock.module is PROCESS-GLOBAL and cannot be reliably un-registered:
// later test files in the same run (AtomicOperations, budget-flow-events
// loader, receipt reversal) import this module and MUST get the real
// implementation. The mock therefore keeps the real class and only swaps the
// factory, delegating back to the real one once this file's tests finish
// (afterAll). The real bindings are captured as VALUES before mock.module
// runs: bun live-patches the already-imported namespace, so reading them off
// the namespace later would return the mock itself (infinite recursion).
const realRepoModule = await import(
  '../../repositories/flow-event-change.repository'
);
const RealFlowEventChangeRepository = realRepoModule.FlowEventChangeRepository;
const realCreateFlowEventChangeRepository =
  realRepoModule.createFlowEventChangeRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const CHANGE = '44444444-4444-4444-8444-444444444444';
const SCHEDULE = '55555555-5555-4555-8555-555555555555';

// Controllable public-path flag: requireBudgetAccess sets usePublicPath.
let usePublicPath = false;

const storedChange = {
  id: CHANGE,
  budgetId: BUDGET,
  itemId: ITEM,
  schId: SCHEDULE,
  pos: 2,
  amt: 2500,
  upd: '2026-07-01T12:00:00.000Z',
};

const repo = {
  findByBudgetId: mock(async () => [storedChange]),
  findByPublicBudget: mock(async () => [storedChange]),
  findByFlowId: mock(async () => [storedChange]),
  findByPosition: mock(async (): Promise<unknown> => storedChange),
  findById: mock(async (): Promise<unknown> => storedChange),
  upsert: mock(async () => storedChange),
  upsertWithTransactions: mock(async () => ({ ...storedChange })),
  addTransaction: mock(async () => undefined),
  markAsInHistory: mock(async () => undefined),
  restoreFromHistory: mock(async () => undefined),
  delete: mock(async () => undefined),
  deleteByPosition: mock(async () => undefined),
  bulkUpsert: mock(async () => [storedChange]),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('budgetId', BUDGET);
    c.set('pgUserId', PG_USER_ID);
    c.set('usePublicPath', usePublicPath);
    await next();
  },
}));

const delegatingFactory = (
  ...args: Parameters<typeof realCreateFlowEventChangeRepository>
) =>
  routeMockActive
    ? (repo as unknown as ReturnType<
        typeof realCreateFlowEventChangeRepository
      >)
    : realCreateFlowEventChangeRepository(...args);

mock.module('../../repositories/flow-event-change.repository', () => ({
  FlowEventChangeRepository: RealFlowEventChangeRepository,
  createFlowEventChangeRepository: delegatingFactory,
}));

// The upsert handler's Transfer-category validation dynamically imports the
// repositories barrel (slice 2.1: createFlowRepository). Mock the SPECIFIC
// source modules (the barrel re-exports their live bindings, so patching the
// sources patches what the barrel hands out), delegating to the real
// factories once this file is done.
const realCategoryModule = await import(
  '../../repositories/category.repository'
);
const RealCategoryRepository = realCategoryModule.CategoryRepository;
const realCreateCategoryRepository =
  realCategoryModule.createCategoryRepository;
const realFlowModule = await import('../../repositories/flow.repository');
const RealFlowRepository = realFlowModule.FlowRepository;
const realCreateFlowRepository = realFlowModule.createFlowRepository;

const categoryRepoStub = {
  findById: mock(async (..._args: unknown[]): Promise<unknown> => null),
};
const flowRepoStub = {
  findById: mock(async (..._args: unknown[]): Promise<unknown> => null),
};

mock.module('../../repositories/category.repository', () => ({
  CategoryRepository: RealCategoryRepository,
  createCategoryRepository: (
    ...args: Parameters<typeof realCreateCategoryRepository>
  ) =>
    routeMockActive
      ? (categoryRepoStub as unknown as ReturnType<
          typeof realCreateCategoryRepository
        >)
      : realCreateCategoryRepository(...args),
}));

mock.module('../../repositories/flow.repository', () => ({
  FlowRepository: RealFlowRepository,
  createFlowRepository: (
    ...args: Parameters<typeof realCreateFlowRepository>
  ) =>
    routeMockActive
      ? (flowRepoStub as unknown as ReturnType<typeof realCreateFlowRepository>)
      : realCreateFlowRepository(...args),
}));

const { default: changesApp } = await import('../changes');

const app = new Hono();
app.route('/api', changesApp);

const json = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  usePublicPath = false;
  for (const m of Object.values(repo)) m.mockClear();
  repo.findById.mockImplementation(async () => storedChange);
  repo.findByPosition.mockImplementation(async () => storedChange);
  categoryRepoStub.findById.mockClear();
  flowRepoStub.findById.mockClear();
  categoryRepoStub.findById.mockImplementation(async () => null);
  flowRepoStub.findById.mockImplementation(async () => null);
});

describe('GET /api/budgets/:budgetId/changes', () => {
  it('threads pgUserId + budgetId into the private-path read', async () => {
    const res = await app.request(`/api/budgets/${BUDGET}/changes`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([storedChange]);
    expect(repo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET, false);
    expect(repo.findByPublicBudget).not.toHaveBeenCalled();
  });

  it('passes includeInHistory=true through', async () => {
    await app.request(`/api/budgets/${BUDGET}/changes?includeInHistory=true`);
    expect(repo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET, true);
  });

  it('uses the public-budget read when access-control flags a public path', async () => {
    usePublicPath = true;
    const res = await app.request(`/api/budgets/${BUDGET}/changes`);

    expect(res.status).toBe(200);
    expect(repo.findByPublicBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      false,
    );
    expect(repo.findByBudgetId).not.toHaveBeenCalled();
  });
});

describe('GET flow-scoped change reads (/flows/ paths)', () => {
  it('maps a repository failure on the flow-changes list to 500 with Flow copy', async () => {
    repo.findByFlowId.mockRejectedValueOnce(new Error('db down'));
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes`,
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to fetch flow changes',
    );
  });

  it('lists changes for one flow', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes`,
    );

    expect(res.status).toBe(200);
    expect(repo.findByFlowId).toHaveBeenCalledWith(PG_USER_ID, ITEM, BUDGET);
  });

  it('reads one change by position, 400s on a non-numeric position, 404s on a miss', async () => {
    const ok = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes/2`,
    );
    expect(ok.status).toBe(200);
    expect(repo.findByPosition).toHaveBeenCalledWith(
      PG_USER_ID,
      ITEM,
      2,
      BUDGET,
    );

    const bad = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes/nope`,
    );
    expect(bad.status).toBe(400);

    repo.findByPosition.mockImplementation(async () => null);
    const miss = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes/9`,
    );
    expect(miss.status).toBe(404);
  });
});

describe('POST /api/budgets/:budgetId/changes (upsert)', () => {
  it('validates and upserts without transactions', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes`,
      json('POST', { itemId: ITEM, schId: SCHEDULE, pos: 2, amt: 2500 }),
    );

    expect(res.status).toBe(201);
    expect(repo.upsert).toHaveBeenCalledTimes(1);
    const [pgUserId, payload] = repo.upsert.mock.calls[0] as unknown as [
      string,
      { budgetId: string; itemId: string; schId: string; pos: number },
    ];
    expect(pgUserId).toBe(PG_USER_ID);
    expect(payload.budgetId).toBe(BUDGET); // stamped from the route path
    expect(payload.itemId).toBe(ITEM);
    expect(repo.upsertWithTransactions).not.toHaveBeenCalled();
  });

  it('routes a txs payload through the single-transaction upsert', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes`,
      json('POST', {
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        txs: [
          {
            id: 'tx-1',
            amount: 2500,
            date: '2026-07-03T12:00:00.000Z',
            description: 'Test Mart',
          },
        ],
      }),
    );

    expect(res.status).toBe(201);
    expect(repo.upsertWithTransactions).toHaveBeenCalledTimes(1);
    expect(repo.upsert).not.toHaveBeenCalled();
    const txs = (
      repo.upsertWithTransactions.mock.calls[0] as unknown[]
    )[2] as Array<{ date: string }>;
    expect(typeof txs[0].date).toBe('string');
  });

  it('400s a Transfer-category change when neither the change nor the flow has a destination', async () => {
    categoryRepoStub.findById.mockImplementation(async () => ({
      id: 'cat-t',
      typ: 'T',
    }));
    // The handler falls back to the flow's own xfr (loaded through the
    // renamed createFlowRepository); none here -> 400, nothing upserted.
    flowRepoStub.findById.mockImplementation(async () => ({
      id: ITEM,
      xfr: undefined,
    }));

    const res = await app.request(
      `/api/budgets/${BUDGET}/changes`,
      json('POST', {
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        amt: 2500,
        cat: 'cat-t',
      }),
    );

    expect(res.status).toBe(400);
    expect(flowRepoStub.findById.mock.calls[0]).toEqual([
      PG_USER_ID,
      ITEM,
      BUDGET,
    ]);
    expect(repo.upsert).not.toHaveBeenCalled();
  });

  it('accepts a Transfer-category change when the flow already has a destination', async () => {
    categoryRepoStub.findById.mockImplementation(async () => ({
      id: 'cat-t',
      typ: 'T',
    }));
    flowRepoStub.findById.mockImplementation(async () => ({
      id: ITEM,
      xfr: 'acc-dest',
    }));

    const res = await app.request(
      `/api/budgets/${BUDGET}/changes`,
      json('POST', {
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        amt: 2500,
        cat: 'cat-t',
      }),
    );

    expect(res.status).toBe(201);
    expect(repo.upsert).toHaveBeenCalledTimes(1);
  });

  it('400s a payload missing the required keys', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes`,
      json('POST', { pos: 2 }),
    );

    expect(res.status).toBe(400);
    expect(repo.upsert).not.toHaveBeenCalled();
  });
});

describe('PUT /api/budgets/:budgetId/changes/:id', () => {
  it('merges the stored identity into the upsert payload', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}`,
      json('PUT', { amt: 3000 }),
    );

    expect(res.status).toBe(200);
    expect(repo.findById).toHaveBeenCalledWith(PG_USER_ID, CHANGE, BUDGET);
    const payload = (repo.upsert.mock.calls[0] as unknown[])[1] as {
      id: string;
      itemId: string;
      schId: string;
      pos: number;
      amt: number;
    };
    expect(payload.id).toBe(CHANGE);
    expect(payload.itemId).toBe(ITEM);
    expect(payload.schId).toBe(SCHEDULE);
    expect(payload.pos).toBe(2);
    expect(payload.amt).toBe(3000);
  });

  it('routes a txs payload through the single-transaction upsert', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}`,
      json('PUT', {
        amt: 3000,
        txs: [
          {
            id: 'tx-1',
            amount: 3000,
            date: '2026-07-03T12:00:00.000Z',
            description: 'Test Mart',
          },
        ],
      }),
    );

    expect(res.status).toBe(200);
    expect(repo.upsertWithTransactions).toHaveBeenCalledTimes(1);
    expect(repo.upsert).not.toHaveBeenCalled();
    const txs = (
      repo.upsertWithTransactions.mock.calls[0] as unknown[]
    )[2] as Array<{ date: string }>;
    expect(typeof txs[0].date).toBe('string');
  });

  it('404s when the change is not visible to the caller', async () => {
    repo.findById.mockImplementation(async () => null);
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}`,
      json('PUT', { amt: 3000 }),
    );

    expect(res.status).toBe(404);
    expect(repo.upsert).not.toHaveBeenCalled();
  });
});

describe('transaction, history, and delete handlers', () => {
  it('adds a validated transaction to a change', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}/transaction`,
      json('POST', {
        amount: 2500,
        date: '2026-07-03T12:00:00.000Z',
        description: 'Test Mart',
      }),
    );

    expect(res.status).toBe(200);
    expect(repo.addTransaction).toHaveBeenCalledTimes(1);
    const [pgUserId, changeId, budgetId] = repo.addTransaction.mock
      .calls[0] as unknown as [string, string, string];
    expect([pgUserId, changeId, budgetId]).toEqual([
      PG_USER_ID,
      CHANGE,
      BUDGET,
    ]);
  });

  it('400s an invalid transaction payload', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}/transaction`,
      json('POST', { amount: 'not-a-number' }),
    );

    expect(res.status).toBe(400);
    expect(repo.addTransaction).not.toHaveBeenCalled();
  });

  it('marks a change as history and restores it', async () => {
    const mark = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}/mark-history`,
      { method: 'POST' },
    );
    expect(mark.status).toBe(200);
    expect(repo.markAsInHistory).toHaveBeenCalledWith(
      PG_USER_ID,
      CHANGE,
      BUDGET,
    );

    const restore = await app.request(
      `/api/budgets/${BUDGET}/changes/${CHANGE}/restore`,
      { method: 'POST' },
    );
    expect(restore.status).toBe(200);
    expect(repo.restoreFromHistory).toHaveBeenCalledWith(
      PG_USER_ID,
      CHANGE,
      BUDGET,
    );
  });

  it('deletes by id and by item position (400 on NaN position)', async () => {
    const byId = await app.request(`/api/budgets/${BUDGET}/changes/${CHANGE}`, {
      method: 'DELETE',
    });
    expect(byId.status).toBe(200);
    expect(repo.delete).toHaveBeenCalledWith(PG_USER_ID, BUDGET, CHANGE);

    const byPos = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes/2`,
      { method: 'DELETE' },
    );
    expect(byPos.status).toBe(200);
    expect(repo.deleteByPosition).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      ITEM,
      2,
    );

    const nan = await app.request(
      `/api/budgets/${BUDGET}/flows/${ITEM}/changes/nope`,
      { method: 'DELETE' },
    );
    expect(nan.status).toBe(400);
  });
});

describe('POST /api/budgets/:budgetId/flows/events/changes/bulk', () => {
  it('validates each change and stamps the path budgetId onto every row', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/events/changes/bulk`,
      json('POST', {
        changes: [
          { itemId: ITEM, schId: SCHEDULE, pos: 2, sort: 1.5 },
          { itemId: ITEM, schId: SCHEDULE, pos: 5, sort: 2.5 },
        ],
      }),
    );

    expect(res.status).toBe(201);
    expect(repo.bulkUpsert).toHaveBeenCalledTimes(1);
    const rows = (repo.bulkUpsert.mock.calls[0] as unknown[])[1] as Array<{
      budgetId: string;
      upd: string;
    }>;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.budgetId === BUDGET)).toBeTrue();
    expect(rows.every((r) => typeof r.upd === 'string')).toBeTrue();
  });

  it('400s when changes is not an array or a row fails validation', async () => {
    const notArray = await app.request(
      `/api/budgets/${BUDGET}/flows/events/changes/bulk`,
      json('POST', { changes: 'nope' }),
    );
    expect(notArray.status).toBe(400);

    const badRow = await app.request(
      `/api/budgets/${BUDGET}/flows/events/changes/bulk`,
      json('POST', { changes: [{ pos: 2 }] }),
    );
    expect(badRow.status).toBe(400);
    expect(repo.bulkUpsert).not.toHaveBeenCalled();
  });
});
