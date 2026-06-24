/**
 * In-process route tests for two receipt route gates (no running server):
 *   - safe param decode: a malformed `:product` escape returns 400, not an
 *     unhandled 500 (the URIError fix).
 *   - taxReportGate: a daily rate-limit hit returns 429, not 403.
 *
 * Auth + budget-access middleware, the DB layer, and the gate's service deps
 * are stubbed with bun:test's mock.module so the handlers run in isolation.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Context, Next } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3456';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';
process.env.CRON_AUTH_TOKEN ||= 'test';
process.env.PLAID_CLIENT_ID ||= 'test';
process.env.PLAID_SECRET ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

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
mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: async (cb: (tx: unknown) => unknown) =>
    cb(() => Promise.resolve([])),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));

const rateLimitAllowed = { value: true };
mock.module('../../utils/rate-limiter', () => ({
  checkRateLimit: async () => ({ allowed: rateLimitAllowed.value }),
  RATE_LIMITS: new Proxy(
    {},
    { get: () => ({ windowMs: 1000, max: 1 }) },
  ) as Record<string, unknown>,
}));
mock.module('../../lib/services/subscription.service', () => ({
  createSubscriptionService: () => ({
    getSubscriptionStatus: async () => ({ isPremium: true }),
  }),
}));

// Plan 5 Phase 2: the refund-suggestion route delegates to this service
// (dynamic import in the handler). A controllable holder lets the route tests
// drive the proposal vs no-match branches.
const refundProposal = { value: null as unknown };
mock.module('../../services/receipt-refund-detect.service', () => ({
  detectRefundProposalForReceipt: async () => refundProposal.value,
  loadRefundDetectReceipts: async () => [],
  buildUnlinkedRefundSurface: () => [],
}));

const { default: receiptsApp } = await import('../receipts');

describe('receipts route gates (in-process)', () => {
  beforeEach(() => {
    rateLimitAllowed.value = true;
  });

  it('returns 400 (not 500) for a malformed :product escape', async () => {
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/insights/products/%',
    );
    expect(res.status).toBe(400);
  });

  it('taxReportGate returns 429 (not 403) when the daily rate limit is hit', async () => {
    rateLimitAllowed.value = false; // premium passes, the rate limit denies
    const res = await receiptsApp.request('/budgets/b1/receipts/tax-report');
    expect(res.status).toBe(429);
  });

  // The edit-access gate (requireBudgetAccess('edit')) is shared middleware,
  // mocked to pass here and tested on its own. These assert the refund-
  // suggestion handler's wiring + response shape over HTTP (the integration
  // tests reach the service directly, not the route).
  describe('refund-suggestion route', () => {
    it('returns the matcher proposal as { suggestion }', async () => {
      const suggestion = {
        originalId: 'o1',
        merchant: 'Desk Co',
        date: '2026-02-01',
        totalCents: 10000,
      };
      refundProposal.value = suggestion;
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/r1/refund-suggestion',
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ suggestion });
    });

    it('returns { suggestion: null } when there is no confident match', async () => {
      refundProposal.value = null;
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/r1/refund-suggestion',
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ suggestion: null });
    });
  });
});
