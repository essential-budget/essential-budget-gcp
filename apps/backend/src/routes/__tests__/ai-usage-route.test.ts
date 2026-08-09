/**
 * In-process route-shape tests for /api/ai-usage (no running server): the
 * allowance responses must speak CREDITS (v2 pricing D7) - the credit view
 * rides on /current, /limit describes the plan in credits, and no route
 * ships dollar-formatted strings (the old costFormatted/"$0.05" fields).
 *
 * Auth middleware is stubbed with mock.module (the standard route-test
 * pattern); the data layer is stubbed with PROTOTYPE spies (never
 * mock.module, which is process-global and would hijack the real modules
 * for later files - see budget-analyze-route.test.ts, which imports the
 * real tracked/subscription services).
 */

import { describe, it, expect, afterEach, mock, spyOn } from 'bun:test';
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

const PG_USER_ID = '22222222-2222-4222-8222-222222222222';

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  requireAuth: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

const { default: aiUsageApp } = await import('../ai-usage');
const { TrackedAIProvider } = await import(
  '../../lib/services/ai-provider-tracked.service'
);
const { AIUsageRepository } = await import(
  '../../repositories/ai-usage.repository'
);
const { createSubscriptionService } = await import(
  '../../lib/services/subscription.service'
);

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
});

/** Assert no dollar-formatted string hides anywhere in a JSON payload (D7). */
const expectNoDollarStrings = (payload: unknown) => {
  expect(JSON.stringify(payload)).not.toContain('$');
};

describe('GET /api/ai-usage/current', () => {
  it('surfaces the service credit view alongside internal diagnostics', async () => {
    const usagePayload = {
      used: 1_000,
      usedPrompt: 700,
      usedCompletion: 300,
      limit: 1_000_000,
      remaining: 999_000,
      percentUsed: 1,
      costCents: 123.4,
      promptCostCents: 100.15,
      completionCostCents: 23.25,
      credits: { creditsUsed: 124, creditsLimit: 500, creditsRemaining: 376 },
      purchasedBalanceCents: 0,
      purchasedDrawnWindowCents: 0,
      resetDate: '2026-08-15T00:00:00.000Z',
      requests: 3,
    };
    const spy = spyOn(
      TrackedAIProvider.prototype,
      'getUserUsage',
    ).mockImplementation(async () => usagePayload);
    restores.push(() => spy.mockRestore());

    const res = await aiUsageApp.request('/current');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      usage: typeof usagePayload;
    };
    expect(body.success).toBe(true);
    expect(body.usage.credits).toEqual({
      creditsUsed: 124,
      creditsLimit: 500,
      creditsRemaining: 376,
    });
    expect(spy).toHaveBeenCalledWith(PG_USER_ID);
    expectNoDollarStrings(body);
  });
});

describe('GET /api/ai-usage/history', () => {
  it('returns raw cent entries with no dollar-formatted fields', async () => {
    const entries = [
      {
        endpoint: 'budget-create',
        model: 'gemini-3.5-flash',
        totalCostCents: 12.5,
        promptCostCents: 10,
        completionCostCents: 2.5,
      },
    ];
    const spy = spyOn(
      AIUsageRepository.prototype,
      'getUserUsageHistory',
    ).mockImplementation(async () => entries as never);
    restores.push(() => spy.mockRestore());

    const res = await aiUsageApp.request('/history?limit=10');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      history: Array<Record<string, unknown>>;
      count: number;
    };
    expect(body.success).toBe(true);
    expect(body.count).toBe(1);
    expect(body.history[0].totalCostCents).toBe(12.5);
    expect(body.history[0]).not.toHaveProperty('costFormatted');
    expect(body.history[0]).not.toHaveProperty('promptCostFormatted');
    expect(body.history[0]).not.toHaveProperty('completionCostFormatted');
    expectNoDollarStrings(body);
  });
});

describe('GET /api/ai-usage/stats', () => {
  it('returns raw cent stats with no dollar-formatted fields', async () => {
    const stats = {
      totalCostCents: 55.5,
      byEndpoint: { 'budget-create': { costCents: 40, requests: 2 } },
      byModel: { 'gemini-3.5-flash': { costCents: 55.5, requests: 3 } },
    };
    const spy = spyOn(
      AIUsageRepository.prototype,
      'getUserUsageStats',
    ).mockImplementation(async () => stats as never);
    restores.push(() => spy.mockRestore());

    const res = await aiUsageApp.request('/stats');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      stats: Record<string, unknown>;
    };
    expect(body.success).toBe(true);
    expect(body.stats.totalCostCents).toBe(55.5);
    expect(body.stats).not.toHaveProperty('totalCostFormatted');
    expectNoDollarStrings(body);
  });
});

describe('GET /api/ai-usage/limit', () => {
  /** The caller's own anniversary window: the 17th, not the 1st. */
  const WINDOW = {
    anchor: new Date('2025-03-17T00:00:00.000Z'),
    start: new Date('2026-08-17T00:00:00.000Z'),
    resetsAt: new Date('2026-09-17T00:00:00.000Z'),
  };

  function stubWindow() {
    const spy = spyOn(
      AIUsageRepository.prototype,
      'getAllowanceWindow',
    ).mockImplementation(async () => WINDOW);
    restores.push(() => spy.mockRestore());
    return spy;
  }

  function stubPremium() {
    const proto = Object.getPrototypeOf(createSubscriptionService()) as {
      getSubscriptionStatus: (id: string) => Promise<unknown>;
    };
    const spy = spyOn(proto, 'getSubscriptionStatus').mockImplementation(
      async () => ({ isPremium: true, tier: 'premium' }) as never,
    );
    restores.push(() => spy.mockRestore());
    return spy;
  }

  it('describes the plan allowance in credits (D7), tokens only as the named backstop', async () => {
    stubPremium();
    stubWindow();

    const res = await aiUsageApp.request('/limit');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      creditsMonthly: number;
      description: string;
      tokenBackstopLimit: number;
    };
    expect(body.creditsMonthly).toBe(500);
    expect(body.description).toBe(
      'Your plan includes 500 AI credits per month',
    );
    expect(body.tokenBackstopLimit).toBeGreaterThan(0);
    expectNoDollarStrings(body);
  });

  it("resets on the caller's own allowance window, not the 1st of next month (D-058)", async () => {
    stubPremium();
    const windowSpy = stubWindow();

    const res = await aiUsageApp.request('/limit');
    const body = (await res.json()) as { resetDate: string };

    // The date must come from the SAME window every allowance gate spends
    // against, resolved for THIS user - the route used to compute the 1st of
    // the next calendar month, which is wrong for anyone whose premium
    // anniversary (or signup day) is not the 1st.
    expect(windowSpy).toHaveBeenCalledWith(PG_USER_ID);
    expect(body.resetDate).toBe(WINDOW.resetsAt.toISOString());
    expect(new Date(body.resetDate).getUTCDate()).not.toBe(1);
  });
});
