/**
 * In-process HTTP test for the receipts accept-bnk-offer route
 * (Item -> Flow rename, slice 2.1): accepting the "Always match {merchant}
 * to {item}?" offer now writes the flow's bank-description through the
 * dynamically imported createFlowRepository. Route path, payload key
 * (flowId since slice 5.1), and response keys.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const realFlowModule = await import('../../repositories/flow.repository');
const RealFlowRepository = realFlowModule.FlowRepository;
const realCreateFlowRepository = realFlowModule.createFlowRepository;
const realReceiptModule = await import('../../repositories/receipt.repository');
const RealReceiptRepository = realReceiptModule.ReceiptRepository;
const realCreateReceiptRepository = realReceiptModule.createReceiptRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '77777777-7777-4777-8777-777777777777';
const FLOW = '33333333-3333-4333-8333-333333333333';

const flowRepoStub = {
  update: mock(async (): Promise<unknown> => ({ id: FLOW, bnk: 'WALMART' })),
};
const receiptRepoStub = {
  findById: mock(
    async (): Promise<unknown> => ({ id: RECEIPT, mer: 'WALMART' }),
  ),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  // Not exercised here (the bnk-offer route is not premium-gated), but the
  // receipts route module registers requirePremium on its sync routes at
  // IMPORT time - and in the pinned full-suite order THIS file
  // imports ../receipts first, so THIS closure is the one baked into the
  // router for every later file. It must therefore behave like the real
  // gate: consult the subscription service AT CALL TIME (dynamic import, so
  // a later file's mock.module of the service - e.g. receipts-route-gates'
  // controllable free/premium toggle - is what actually answers) and refuse
  // non-premium with the canonical SUBSCRIPTION_REQUIRED shape.
  requirePremium: async (c: Context, next: Next) => {
    const { createSubscriptionService } = await import(
      '../../lib/services/subscription.service'
    );
    const status =
      await createSubscriptionService().getSubscriptionStatus(PG_USER_ID);
    if (!status.isPremium) {
      return c.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'This feature requires an active premium subscription.',
          isPremium: false,
        },
        403,
      );
    }
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('budgetId', BUDGET);
    c.set('pgUserId', PG_USER_ID);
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

mock.module('../../repositories/flow.repository', () => ({
  FlowRepository: RealFlowRepository,
  createFlowRepository: (
    ...args: Parameters<typeof realCreateFlowRepository>
  ) =>
    routeMockActive
      ? (flowRepoStub as unknown as ReturnType<typeof realCreateFlowRepository>)
      : realCreateFlowRepository(...args),
}));

mock.module('../../repositories/receipt.repository', () => ({
  ReceiptRepository: RealReceiptRepository,
  createReceiptRepository: (
    ...args: Parameters<typeof realCreateReceiptRepository>
  ) =>
    routeMockActive
      ? (receiptRepoStub as unknown as ReturnType<
          typeof realCreateReceiptRepository
        >)
      : realCreateReceiptRepository(...args),
}));

const { default: receiptsApp } = await import('../receipts');

const app = new Hono();
app.route('/api', receiptsApp);

beforeEach(() => {
  flowRepoStub.update.mockClear();
  receiptRepoStub.findById.mockClear();
  flowRepoStub.update.mockResolvedValue({ id: FLOW, bnk: 'WALMART' });
  receiptRepoStub.findById.mockResolvedValue({ id: RECEIPT, mer: 'WALMART' });
});

describe('POST /receipts/:receiptId/accept-bnk-offer (Flow repository write)', () => {
  it("writes the merchant into the flow's bnk via createFlowRepository.update", async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/receipts/${RECEIPT}/accept-bnk-offer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: FLOW }),
      },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      flowId: FLOW,
      bnk: 'WALMART',
    });
    expect(flowRepoStub.update).toHaveBeenCalledWith(PG_USER_ID, FLOW, {
      bnk: 'WALMART',
    });
  });

  it('404s when the flow update matches nothing (RLS or unknown id)', async () => {
    flowRepoStub.update.mockResolvedValue(null);
    const res = await app.request(
      `/api/budgets/${BUDGET}/receipts/${RECEIPT}/accept-bnk-offer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: FLOW }),
      },
    );
    expect(res.status).toBe(404);
  });

  it('404s when the receipt has no merchant', async () => {
    receiptRepoStub.findById.mockResolvedValue(null);
    const res = await app.request(
      `/api/budgets/${BUDGET}/receipts/${RECEIPT}/accept-bnk-offer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: FLOW }),
      },
    );
    expect(res.status).toBe(404);
    expect(flowRepoStub.update).not.toHaveBeenCalled();
  });
});
