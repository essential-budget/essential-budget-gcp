/**
 * In-process HTTP test for the budget bootstrap route's `items` include
 * (Item -> Flow rename, slice 2.1): the handler now loads the budget parents
 * through createFlowRepository while the `items` RESPONSE KEY and route path
 * stay unchanged wire contracts. Drives both the private and public paths
 * (public strips bank fields).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// Capture real barrel bindings as VALUES before mock.module live-patches the
// namespace; delegate back to the real factories once this file is done.
const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateFlowRepository = realRepos.createFlowRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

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

// budgets.ts pulls in the sharing/AI/flag sub-route modules, which import
// more names off middleware/auth than authMiddleware - keep them real.
const realAuth = await import('../../middleware/auth');
const realAuthExports = { ...realAuth };

mock.module('../../middleware/auth', () => ({
  ...realAuthExports,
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
    c.set('isPublic', usePublicPath);
    // The view gate stashes the fetched budget row; the handler reuses it.
    c.set('budget', { id: BUDGET, nm: 'Budget', perm: 'owner' });
    await next();
  },
}));

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: async (cb: (tx: unknown) => unknown) =>
    cb(() => Promise.resolve([])),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));

const delegatingFlowFactory = (
  ...args: Parameters<typeof realCreateFlowRepository>
) =>
  routeMockActive
    ? (flowRepo as unknown as ReturnType<typeof realCreateFlowRepository>)
    : realCreateFlowRepository(...args);

mock.module('../../repositories', () => ({
  ...realBarrel,
  createFlowRepository: delegatingFlowFactory,
}));

const { default: budgetRoutes } = await import('../budgets');

const app = new Hono();
app.route('/api/budgets', budgetRoutes);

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
