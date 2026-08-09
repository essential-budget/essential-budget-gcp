/**
 * AIUsageRepository - unit suite over the injected client seam.
 *
 * The fake sql client is INJECTED through the new constructor argument (the
 * table-function-queries pattern; a process-global mock of db/config would
 * poison every other suite in the shared bun test process). It dispatches on
 * the query text, so each method's query SHAPE and row PARSING are pinned.
 *
 * v2 pricing D8 rules pinned here:
 *  - checkMonthlyBudget consumes the purchased-balance columns of
 *    fn_check_monthly_ai_budget: used_cents is monthly-attributed spend,
 *    remaining = monthly headroom + purchased balance, and `allowed` stays
 *    true while EITHER monthly headroom or purchased balance remains.
 *  - recording PREMIUM-billed spend triggers the purchased-credit draw
 *    (fn_draw_ai_purchased_credits) over the user's allowance window;
 *    credits/free-billed spend and zero-cost (failed) requests never draw.
 *
 * The real SQL semantics live in integration-tests/ai-credit-purchase.test.ts.
 */

import { describe, it, expect, beforeEach, spyOn, afterEach } from 'bun:test';
import type { sql } from '../../db/config';
import { AIUsageRepository } from '../ai-usage.repository';
import { MONTHLY_AI_BUDGET_CENTS } from '../../lib/config/ai-pricing.config';
import { redisService } from '../../services/redis';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SIGNUP_AT = new Date('2026-01-15T00:00:00.000Z');

interface Call {
  q: string;
  args: unknown[];
}

const calls: Call[] = [];

/** Per-test row overrides, matched by a substring of the normalised query. */
let handlers: Array<{
  match: string;
  rows: unknown[] | (() => unknown[]);
}> = [];

function makeFakeSql(): typeof sql {
  const tag = (strings: TemplateStringsArray, ...args: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push({ q, args });
    for (const h of handlers) {
      if (q.includes(h.match)) {
        const rows = typeof h.rows === 'function' ? h.rows() : h.rows;
        return Promise.resolve(rows);
      }
    }
    return Promise.resolve([]);
  };
  return tag as unknown as typeof sql;
}

function makeRepo() {
  return new AIUsageRepository(makeFakeSql());
}

/** The users row getAllowanceWindow reads (never-premium: signup anchor). */
const allowanceRow = {
  match: 'AS signup_at',
  rows: [
    { signup_at: SIGNUP_AT, premium_at: null, manual_premium_set_at: null },
  ],
};

const drawCalls = () =>
  calls.filter((c) => c.q.includes('fn_draw_ai_purchased_credits'));

beforeEach(() => {
  calls.length = 0;
  handlers = [allowanceRow];
});

const baseUsage = {
  userId: USER_ID,
  endpoint: 'budget-analyze',
  model: 'gemini-test',
  promptTokens: 10,
  completionTokens: 5,
  totalTokens: 15,
  responseTimeMs: 100,
  promptCostCents: 1,
  completionCostCents: 1.5,
  totalCostCents: 2.5,
};

describe('recordUsage + the purchased-credit draw hook (D8)', () => {
  it('premium-billed spend inserts the row, then draws over the allowance window', async () => {
    await makeRepo().recordUsage(baseUsage);

    expect(calls[0].q).toContain('INSERT INTO ai_usage');
    const draws = drawCalls();
    expect(draws).toHaveLength(1);
    // Draw runs against the unified monthly budget over the user's window
    // (the 15th, from the signup anchor).
    expect(draws[0].args[1]).toBe(MONTHLY_AI_BUDGET_CENTS);
    expect((draws[0].args[2] as Date).getUTCDate()).toBe(15);
  });

  it('icon-credit-billed spend never draws from the purchased AI balance', async () => {
    await makeRepo().recordUsage({ ...baseUsage, billingSource: 'credits' });
    expect(drawCalls()).toHaveLength(0);
  });

  it('a zero-cost (failed) request never draws', async () => {
    await makeRepo().recordUsage({
      ...baseUsage,
      promptCostCents: 0,
      completionCostCents: 0,
      totalCostCents: 0,
      error: 'boom',
    });
    expect(drawCalls()).toHaveLength(0);
  });

  it('a draw failure is swallowed (self-heals on the next premium call)', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'fn_draw_ai_purchased_credits',
        rows: () => {
          throw new Error('db down');
        },
      },
    ];
    // Must not throw - recordUsage is best-effort by contract.
    await makeRepo().recordUsage(baseUsage);
    expect(calls[0].q).toContain('INSERT INTO ai_usage');
  });
});

describe('recordImageUsage', () => {
  const imageUsage = {
    userId: USER_ID,
    endpoint: 'theme-image',
    model: 'imagen-test',
    imageCount: 1,
    costCents: 4,
    responseTimeMs: 900,
  };

  it('premium image spend draws too (same choke point)', async () => {
    await makeRepo().recordImageUsage(imageUsage);
    expect(calls[0].q).toContain('INSERT INTO ai_usage');
    expect(drawCalls()).toHaveLength(1);
  });

  it('credits-billed icon generation never draws', async () => {
    await makeRepo().recordImageUsage({
      ...imageUsage,
      billingSource: 'credits',
    });
    expect(drawCalls()).toHaveLength(0);
  });
});

describe('recordImageUsageWithQuotaEvent', () => {
  afterEach(() => {
    // restore any spies
  });

  it('records, draws, then publishes the refreshed quota', async () => {
    const publishSpy = spyOn(redisService, 'publish').mockResolvedValue(
      undefined as never,
    );
    handlers = [
      allowanceRow,
      {
        match: 'fn_check_monthly_ai_budget',
        rows: [
          {
            allowed: true,
            used_cents: '100',
            limit_cents: '500',
            remaining_cents: '400',
            text_cost_cents: '0',
            image_cost_cents: '100',
            request_count: '1',
            image_count: '1',
            purchased_balance_cents: '0',
            purchased_drawn_window_cents: '0',
          },
        ],
      },
    ];
    try {
      await makeRepo().recordImageUsageWithQuotaEvent(
        {
          userId: USER_ID,
          endpoint: 'theme-image',
          model: 'imagen-test',
          imageCount: 1,
          costCents: 4,
          responseTimeMs: 900,
        },
        500,
        'firebase-uid-1',
      );
      expect(drawCalls()).toHaveLength(1);
      expect(publishSpy).toHaveBeenCalledTimes(1);
    } finally {
      publishSpy.mockRestore();
    }
  });
});

describe('checkMonthlyBudget (purchased-balance semantics, D8)', () => {
  function budgetRows(overrides: Record<string, string | boolean> = {}) {
    return [
      {
        allowed: true,
        used_cents: '0',
        limit_cents: '500',
        remaining_cents: '500',
        text_cost_cents: '0',
        image_cost_cents: '0',
        request_count: '0',
        image_count: '0',
        purchased_balance_cents: '0',
        purchased_drawn_window_cents: '0',
        ...overrides,
      },
    ];
  }

  it('parses the purchased columns and sums remaining = headroom + balance', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'fn_check_monthly_ai_budget',
        rows: budgetRows({
          used_cents: '480',
          purchased_balance_cents: '500',
          purchased_drawn_window_cents: '0',
        }),
      },
    ];
    const budget = await makeRepo().checkMonthlyBudget(USER_ID, 500);
    expect(budget.usedCents).toBe(480);
    expect(budget.purchasedBalanceCents).toBe(500);
    expect(budget.purchasedDrawnWindowCents).toBe(0);
    // 20c monthly headroom + 500c purchased balance.
    expect(budget.remainingCents).toBe(520);
    expect(budget.allowed).toBe(true);
  });

  it('monthly allowance exhausted but balance remaining: still allowed', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'fn_check_monthly_ai_budget',
        rows: budgetRows({
          used_cents: '505',
          purchased_balance_cents: '250',
          purchased_drawn_window_cents: '250',
        }),
      },
    ];
    const budget = await makeRepo().checkMonthlyBudget(USER_ID, 500);
    expect(budget.allowed).toBe(true);
    expect(budget.remainingCents).toBe(250);
    expect(budget.purchasedDrawnWindowCents).toBe(250);
  });

  it('monthly exhausted AND balance empty: blocked', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'fn_check_monthly_ai_budget',
        rows: budgetRows({
          used_cents: '501',
          purchased_balance_cents: '0',
          purchased_drawn_window_cents: '500',
        }),
      },
    ];
    const budget = await makeRepo().checkMonthlyBudget(USER_ID, 500);
    expect(budget.allowed).toBe(false);
    expect(budget.remainingCents).toBe(0);
  });

  it('no rows: clean-slate default carries the purchased fields', async () => {
    handlers = [
      allowanceRow,
      { match: 'fn_check_monthly_ai_budget', rows: [] },
    ];
    const budget = await makeRepo().checkMonthlyBudget(USER_ID, 500);
    expect(budget.allowed).toBe(true);
    expect(budget.purchasedBalanceCents).toBe(0);
    expect(budget.purchasedDrawnWindowCents).toBe(0);
  });

  it('a query error fails OPEN with the full field set', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'fn_check_monthly_ai_budget',
        rows: () => {
          throw new Error('db down');
        },
      },
    ];
    const budget = await makeRepo().checkMonthlyBudget(USER_ID, 500);
    expect(budget.allowed).toBe(true);
    expect(budget.remainingCents).toBe(500);
    expect(budget.purchasedBalanceCents).toBe(0);
  });
});

describe('remaining query methods run through the injected client', () => {
  it('getUserMonthlyUsage parses the aggregate row', async () => {
    handlers = [
      allowanceRow,
      {
        match: 'AS total_tokens',
        rows: [
          {
            total_tokens: '100',
            prompt_tokens: '60',
            completion_tokens: '40',
            total_requests: '3',
            total_cost_cents: '12',
            prompt_cost_cents: '7',
            completion_cost_cents: '5',
            text_cost_cents: '10',
            image_cost_cents: '2',
            image_count: '1',
            last_request_at: null,
          },
        ],
      },
    ];
    const usage = await makeRepo().getUserMonthlyUsage(USER_ID);
    expect(usage.totalTokens).toBe(100);
    expect(usage.totalCostCents).toBe(12);
  });

  it('getUserUsageHistory maps rows', async () => {
    handlers = [
      {
        match: 'ORDER BY created_at DESC',
        rows: [
          {
            id: 'u1',
            user_id: USER_ID,
            endpoint: 'budget-analyze',
            model: 'gemini-test',
            reasoning_level: null,
            prompt_tokens: 1,
            completion_tokens: 2,
            total_tokens: 3,
            response_time_ms: 10,
            prompt_cost_cents: 0.1,
            completion_cost_cents: 0.2,
            total_cost_cents: 0.3,
            request_id: null,
            error: null,
            metadata: null,
            created_at: new Date(),
          },
        ],
      },
    ];
    const history = await makeRepo().getUserUsageHistory(USER_ID, 10, 0);
    expect(history).toHaveLength(1);
    expect(history[0].totalCostCents).toBe(0.3);
  });

  it('getUserUsageStats covers all four date-filter branches', async () => {
    const repo = makeRepo();
    const start = new Date('2026-08-01T00:00:00.000Z');
    const end = new Date('2026-08-08T00:00:00.000Z');
    for (const [s, e] of [
      [start, end],
      [start, undefined],
      [undefined, end],
      [undefined, undefined],
    ] as const) {
      const stats = await repo.getUserUsageStats(USER_ID, s, e);
      expect(stats.totalRequests).toBe(0);
      expect(stats.byEndpoint).toEqual({});
      expect(stats.byModel).toEqual({});
    }
    // 3 queries per call (overall, byEndpoint, byModel) x 4 combinations.
    expect(calls).toHaveLength(12);
  });

  it('token backstop helpers read the monthly usage', async () => {
    const repo = makeRepo();
    expect(await repo.hasExceededMonthlyLimit(USER_ID, 1)).toBe(false);
    expect(await repo.getRemainingTokens(USER_ID, 100)).toBe(100);
  });

  it('updateUsageError updates by request id', async () => {
    await makeRepo().updateUsageError('req-1', 'validation failed');
    expect(calls[0].q).toContain('UPDATE ai_usage');
    expect(calls[0].args).toEqual(['validation failed', 'req-1']);
  });

  it('countMonthlyRequestsByEndpoint parses the count', async () => {
    handlers = [{ match: 'as count', rows: [{ count: '7' }] }];
    expect(
      await makeRepo().countMonthlyRequestsByEndpoint(USER_ID, 'moderation'),
    ).toBe(7);
  });
});
