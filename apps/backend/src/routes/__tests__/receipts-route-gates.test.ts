/**
 * In-process route tests for two receipt route gates (no running server):
 *   - safe param decode: a malformed `:product` escape returns 400, not an
 *     unhandled 500 (the URIError fix).
 *   - taxReportGate: the report is free for everyone (a free viewer is never
 *     403); a daily rate-limit hit returns 429.
 *
 * Auth + budget-access middleware, the DB layer, and the gate's service deps
 * are stubbed with bun:test's mock.module so the handlers run in isolation.
 */

import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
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
// Controllable so a test can simulate a FREE (non-premium) viewer. It drives
// the telemetry `tier` on the (free-for-everyone) insight routes and lets the
// tax-report test confirm a free viewer is not gated; the outer beforeEach
// resets it between tests.
const subscriptionPremium = { value: true };
mock.module('../../lib/services/subscription.service', () => ({
  createSubscriptionService: () => ({
    getSubscriptionStatus: async () => ({
      isPremium: subscriptionPremium.value,
    }),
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
// Slice 5: the apply route runs the REAL service; its transaction boundary is
// stubbed per test through the deps holder (never mock.module, which is
// process-global and would leak into the service's own unit suite).
const { receiptBudgetApplyDeps } = await import(
  '../../services/receipt-budget-apply.service'
);
const { ReceiptProposalApplyError } = await import(
  '../../errors/receipt.errors'
);

describe('receipts route gates (in-process)', () => {
  beforeEach(() => {
    rateLimitAllowed.value = true;
    subscriptionPremium.value = true;
  });

  it('returns 400 (not 500) for a malformed :product escape', async () => {
    const res = await receiptsApp.request(
      '/budgets/b1/receipts/reports/prices/%',
    );
    expect(res.status).toBe(400);
  });

  it('serves the tax report to a free viewer (free for everyone, no 403)', async () => {
    subscriptionPremium.value = false; // a free (non-premium) viewer
    const res = await receiptsApp.request('/budgets/b1/receipts/tax-report');
    expect(res.status).toBe(200);
  });

  it('taxReportGate returns 429 (not 403) when the daily rate limit is hit', async () => {
    rateLimitAllowed.value = false; // free for everyone; the rate limit denies
    const res = await receiptsApp.request('/budgets/b1/receipts/tax-report');
    expect(res.status).toBe(429);
  });

  // The read-only report surfaces (overview, recap, per-product drill-down)
  // are FREE for everyone (Plan 2 decision 10): each carries only
  // requireBudgetAccess('view') and NO requirePremium gate. A free viewer must
  // reach them - never a 403. (The recap still carries tier as telemetry.)
  describe('report read routes are free for everyone (no premium gate)', () => {
    beforeEach(() => {
      subscriptionPremium.value = false; // a free (non-premium) viewer
    });

    it('serves the Overview report to a free viewer (200)', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/overview',
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { months: unknown[] };
      expect(Array.isArray(body.months)).toBe(true);
    });

    it('serves a Year in Receipts recap to a free viewer (200, tier free)', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/recap/year/2025',
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tier: string };
      expect(body.tier).toBe('free');
    });

    it('reaches per-product detail as a free viewer: 404 on no data, never a 403 premium gate', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/reports/prices/milk',
      );
      // A data-driven 404 (no eligible purchases), NOT a premium 403.
      expect(res.status).toBe(404);
    });

    it('serves the receipt budget proposal to a free viewer (200, collecting when empty)', async () => {
      const res = await receiptsApp.request(
        '/budgets/b1/receipts/budget-proposal',
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        state: string;
        proposals: unknown[];
        update: unknown;
      };
      // The stubbed DB returns no receipts and no structure.
      expect(body.state).toBe('collecting');
      expect(body.proposals).toEqual([]);
      expect(body.update).toBeNull();
    });
  });

  // The apply route (slice 5): Zod gate, the missing-account guard, and the
  // error-to-status mapping over HTTP. The service's own orchestration and
  // the real DB semantics are covered in its unit and integration suites.
  describe('budget-proposal apply route', () => {
    const originalWithTransaction = receiptBudgetApplyDeps.withTransaction;
    const stubOutcome = (outcome: unknown) => {
      receiptBudgetApplyDeps.withTransaction = (async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      }) as typeof receiptBudgetApplyDeps.withTransaction;
    };
    afterEach(() => {
      receiptBudgetApplyDeps.withTransaction = originalWithTransaction;
    });

    const revisionBody = {
      selections: [
        {
          kind: 'revision',
          flowId: '11111111-1111-4111-8111-111111111111',
          scheduleId: '22222222-2222-4222-8222-222222222222',
          amountCents: 7200,
        },
      ],
    };
    const post = (body: unknown) =>
      receiptsApp.request('/budgets/b1/receipts/budget-proposal/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    it('rejects an invalid body with 400 (Zod gate)', async () => {
      const res = await post({ selections: [] });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Invalid input');
    });

    it('rejects category selections without a paying account (400, D10)', async () => {
      const res = await post({
        selections: [{ kind: 'category', dept: 'produce', amountCents: 21800 }],
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe(
        'Choose a paying account before building your budget.',
      );
    });

    it('returns the apply result on success (200)', async () => {
      const result = {
        accountCreated: false,
        createdCategories: 0,
        reusedCategories: 0,
        createdFlows: 0,
        revisedFlows: 1,
        skipped: [],
      };
      stubOutcome(result);
      const res = await post(revisionBody);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(result);
    });

    it('maps a stale-proposal apply error to its status (409)', async () => {
      stubOutcome(new ReceiptProposalApplyError('Proposal is stale.', 409));
      const res = await post(revisionBody);
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Proposal is stale.');
    });

    it('maps a repository resource-limit error to 429', async () => {
      stubOutcome(new Error('Category limit reached (250 per budget).'));
      const res = await post(revisionBody);
      expect(res.status).toBe(429);
    });

    it('maps an unexpected failure to 500', async () => {
      stubOutcome(new Error('connection reset'));
      const res = await post(revisionBody);
      expect(res.status).toBe(500);
    });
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
