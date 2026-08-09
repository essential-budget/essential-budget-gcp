/**
 * In-process route-shape test for GET /api/generate/quota (no running
 * server): the meter's source of truth must carry the user-facing CREDIT
 * view alongside the internal cent fields (v2 pricing D7: 1 credit = 1 cent
 * internally, meters present credits only, never dollars).
 *
 * Auth middleware is stubbed with mock.module (standard route-test pattern;
 * the stub also seeds `pgUser`, which getAuthenticatedPgUser reads first, so
 * no user-repository call happens). The budget check is stubbed with a
 * PROTOTYPE spy - never mock.module for the data layer, which is
 * process-global and would hijack the real module for later files.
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

const PG_USER_ID = '33333333-3333-4333-8333-333333333333';

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
  requireAuth: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    c.set('pgUser', { id: PG_USER_ID });
    await next();
  },
}));

const { default: generationRoutes } = await import(
  '../theme-generation.routes'
);
const { AIUsageRepository } = await import(
  '../../repositories/ai-usage.repository'
);

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
});

const budgetCheck = (usedCents: number) => ({
  allowed: usedCents < 500,
  usedCents,
  limitCents: 500,
  remainingCents: Math.max(0, 500 - usedCents),
  textCostCents: usedCents,
  imageCostCents: 0,
  requestCount: 1,
  imageCount: 0,
  purchasedBalanceCents: 0,
  purchasedDrawnWindowCents: 0,
  windowStart: new Date('2026-07-15T00:00:00.000Z'),
  resetsAt: new Date('2026-08-15T00:00:00.000Z'),
});

describe('GET /api/generate/quota', () => {
  it('carries the credit view alongside the internal cent fields (D7)', async () => {
    // Fractional cents (per-million-token pricing): the credit view rounds a
    // started credit UP and used + remaining always equals the limit.
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(123.4));
    restores.push(() => spy.mockRestore());

    const res = await generationRoutes.request('/quota');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      percentUsed: number;
      usedCents: number;
      limitCents: number;
      remainingCents: number;
      creditsUsed: number;
      creditsLimit: number;
      creditsRemaining: number;
    };
    expect(body.usedCents).toBe(123.4);
    expect(body.limitCents).toBe(500);
    expect(body.creditsUsed).toBe(124);
    expect(body.creditsLimit).toBe(500);
    expect(body.creditsRemaining).toBe(376);
    expect(body.creditsUsed + body.creditsRemaining).toBe(body.creditsLimit);
    expect(JSON.stringify(body)).not.toContain('$');
  });

  it('an exhausted window reports zero credits remaining', async () => {
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(500));
    restores.push(() => spy.mockRestore());

    const res = await generationRoutes.request('/quota');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      creditsUsed: number;
      creditsRemaining: number;
      percentUsed: number;
    };
    expect(body.creditsUsed).toBe(500);
    expect(body.creditsRemaining).toBe(0);
    expect(body.percentUsed).toBe(100);
  });

  it('carries the purchased-credit fields for the combined meter (D8)', async () => {
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => ({
      ...budgetCheck(500),
      allowed: true,
      remainingCents: 480,
      purchasedBalanceCents: 480,
      purchasedDrawnWindowCents: 20,
    }));
    restores.push(() => spy.mockRestore());

    const res = await generationRoutes.request('/quota');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      purchasedBalanceCents: number;
      purchasedDrawnWindowCents: number;
      remainingCents: number;
    };
    expect(body.purchasedBalanceCents).toBe(480);
    expect(body.purchasedDrawnWindowCents).toBe(20);
    expect(body.remainingCents).toBe(480);
  });
});

describe('POST /api/generate/icon budget gate (D8 draw order)', () => {
  it('blocks with 429 only when monthly headroom AND purchased balance are both gone', async () => {
    const spy = spyOn(
      AIUsageRepository.prototype,
      'checkMonthlyBudget',
    ).mockImplementation(async () => budgetCheck(500)); // remaining 0, balance 0
    restores.push(() => spy.mockRestore());

    const res = await generationRoutes.request('/icon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'a red house' }),
    });
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('AI credits');
  });

  // The complementary case (monthly exhausted but a purchased balance keeps
  // the gate OPEN) is pinned where the contract lives: the repository's
  // checkMonthlyBudget suite (allowed/remaining semantics) and the receipt
  // scan gate's purchased-balance test - running it through this route would
  // drive the whole icon-generation pipeline, which is not this gate's scope.
});
