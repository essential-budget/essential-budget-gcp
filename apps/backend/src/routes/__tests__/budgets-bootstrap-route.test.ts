/**
 * In-process HTTP test for the budget bootstrap handler's `flows` include
 * (Item -> Flow rename, slice 2.1): the handler loads the budget parents
 * through createFlowRepository while the route path and response keys stay
 * unchanged wire contracts. Drives both the private and public paths
 * (public strips bank fields) plus the retired include=items rejection.
 *
 * It imports ONLY the small `budgets-bootstrap.handler` module and injects
 * its repo stub through the `budgetsBootstrapDeps` DI holder: NO mock.module
 * anywhere. Earlier revisions mocked middleware/auth, access-control,
 * db/config and the repositories barrel process-wide and then imported the
 * whole `../budgets` aggregate, which preloaded the sharing/AI/analyze route
 * chains with real bindings and stole every later route test's mock.module
 * initialization race (D-035); the un-gated auth stub also leaked into the
 * rest of the run. A tiny app mounts a fake view gate (mirroring what
 * requireBudgetAccess stashes in context) ahead of the real handler.
 *
 * The one-line mount wiring in budgets.ts is not covered here; the
 * integration suite exercises the real route end to end.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import {
  getBudgetBootstrapHandler,
  budgetsBootstrapDeps,
} from '../budgets-bootstrap.handler';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';

let usePublicPath = false;

const storedFlow = {
  id: FLOW,
  bgt: BUDGET,
  nm: 'Groceries',
  bnk: 'GROC STORE 123',
  sch: [],
  upd: '2026-07-01T12:00:00.000Z',
};

const flowRepo = {
  findByBudgetId: mock(async () => [storedFlow]),
  findByPublicBudget: mock(async () => [storedFlow]),
};

// Inject the stub via the DI holder; restore the real factory when done.
const realCreateFlowRepository = budgetsBootstrapDeps.createFlowRepository;
budgetsBootstrapDeps.createFlowRepository = (() =>
  flowRepo) as unknown as typeof realCreateFlowRepository;

afterAll(() => {
  budgetsBootstrapDeps.createFlowRepository = realCreateFlowRepository;
});

// A tiny app that mirrors the real mount: a view gate (stashing the verified
// ids and the fetched budget row in context, like requireBudgetAccess does)
// followed by the real handler.
const app = new Hono<{
  Variables: {
    budgetId: string;
    pgUserId: string;
    isPublic: boolean;
    usePublicPath: boolean;
    budget: { id: string; nm: string; perm?: string };
  };
}>();
app.get(
  '/api/budgets/:id/bootstrap',
  async (c, next) => {
    c.set('budgetId', BUDGET);
    c.set('pgUserId', PG_USER_ID);
    c.set('usePublicPath', usePublicPath);
    c.set('isPublic', usePublicPath);
    // The view gate stashes the fetched budget row; the handler reuses it.
    // The x-no-perm header simulates a row the gate fetched without the
    // precomputed permission subquery, driving the getUserPermission
    // fallback branch.
    c.set(
      'budget',
      c.req.header('x-no-perm')
        ? { id: BUDGET, nm: 'Budget' }
        : { id: BUDGET, nm: 'Budget', perm: 'owner' },
    );
    await next();
  },
  getBudgetBootstrapHandler as never,
);

beforeEach(() => {
  usePublicPath = false;
  flowRepo.findByBudgetId.mockClear();
  flowRepo.findByPublicBudget.mockClear();
});

describe('GET /api/budgets/:id/bootstrap include=flows (Flow repository, slice 5.1 wire)', () => {
  it('loads flows through createFlowRepository on the private path (flows key)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=flows`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      flows: Array<{ id: string; bnk?: string }>;
    };
    expect(body.flows).toHaveLength(1);
    expect(body.flows[0].id).toBe(FLOW);
    // Private (direct-access) viewers keep bank fields.
    expect(body.flows[0].bnk).toBe('GROC STORE 123');
    expect(flowRepo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET);
  });

  it('loads flows via the public path and strips bank fields', async () => {
    usePublicPath = true;
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=flows`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      flows: Array<{ id: string; bnk?: string }>;
    };
    expect(body.flows).toHaveLength(1);
    expect(body.flows[0].bnk).toBeUndefined();
    expect(flowRepo.findByPublicBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
    );
    expect(flowRepo.findByBudgetId).not.toHaveBeenCalled();
  });

  it('rejects the retired include=items value (400)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=items`,
    );
    expect(res.status).toBe(400);
    expect(flowRepo.findByBudgetId).not.toHaveBeenCalled();
  });
});

// Coverage for the remaining includes: each is loaded through its own
// injected factory, public viewers get masked account names, and a budget
// row without a precomputed permission falls back to getUserPermission.
const accountRepo = {
  findByBudgetId: mock(async () => [
    { id: 'a1', nm: 'Chase Checking', bal: 1000 },
  ]),
  findByPublicBudget: mock(async () => [
    { id: 'a1', nm: 'Chase Checking', bal: 1000 },
  ]),
};
const categoryRepo = {
  findByBudgetId: mock(async () => [{ id: 'k1', nm: 'Food' }]),
  findByPublicBudget: mock(async () => [{ id: 'k1', nm: 'Food' }]),
};
const changeRepo = {
  findByBudgetId: mock(async () => [{ id: 'c1', itemId: FLOW }]),
  findByPublicBudget: mock(async () => [{ id: 'c1', itemId: FLOW }]),
};
const budgetRepo = {
  findById: mock(async () => ({ id: BUDGET, nm: 'Budget' })),
  getUserPermission: mock(async () => 'edit'),
};

const realCreateAccountRepository =
  budgetsBootstrapDeps.createAccountRepository;
const realCreateCategoryRepository =
  budgetsBootstrapDeps.createCategoryRepository;
const realCreateChangeRepository =
  budgetsBootstrapDeps.createFlowEventChangeRepository;
const realCreateBudgetRepository = budgetsBootstrapDeps.createBudgetRepository;
budgetsBootstrapDeps.createAccountRepository = (() =>
  accountRepo) as unknown as typeof realCreateAccountRepository;
budgetsBootstrapDeps.createCategoryRepository = (() =>
  categoryRepo) as unknown as typeof realCreateCategoryRepository;
budgetsBootstrapDeps.createFlowEventChangeRepository = (() =>
  changeRepo) as unknown as typeof realCreateChangeRepository;
budgetsBootstrapDeps.createBudgetRepository = (() =>
  budgetRepo) as unknown as typeof realCreateBudgetRepository;

afterAll(() => {
  budgetsBootstrapDeps.createAccountRepository = realCreateAccountRepository;
  budgetsBootstrapDeps.createCategoryRepository = realCreateCategoryRepository;
  budgetsBootstrapDeps.createFlowEventChangeRepository =
    realCreateChangeRepository;
  budgetsBootstrapDeps.createBudgetRepository = realCreateBudgetRepository;
});

describe('GET /api/budgets/:id/bootstrap remaining includes', () => {
  it('loads accounts, categories and changes on the private path, unmasked', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=accounts&include=categories&include=changes`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      accounts: Array<{ nm: string }>;
      categories: Array<{ id: string }>;
      changes: Array<{ id: string }>;
    };
    expect(body.accounts[0].nm).toBe('Chase Checking');
    expect(body.categories[0].id).toBe('k1');
    expect(body.changes[0].id).toBe('c1');
    expect(accountRepo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET);
  });

  it('masks account names for public viewers', async () => {
    usePublicPath = true;
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=accounts`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ nm: string }> };
    expect(body.accounts[0].nm).not.toBe('Chase Checking');
    expect(accountRepo.findByPublicBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
    );
  });

  it('falls back to getUserPermission when the stashed budget row has no perm', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/bootstrap?include=permission`,
      { headers: { 'x-no-perm': '1' } },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { permission: string };
    expect(body.permission).toBe('edit');
    expect(budgetRepo.getUserPermission).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
    );
  });
});
