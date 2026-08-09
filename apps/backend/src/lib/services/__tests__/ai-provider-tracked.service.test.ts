/**
 * Unit tests for TrackedAIProvider focused on the thinking-tokens cost rollup.
 *
 * The contract the migration-064 commit established:
 *  - response.tokens.thinking flows through to recordUsage as thinkingTokens
 *    (recorded in a dedicated column for analytics)
 *  - response.tokens.thinking is billed at the output rate, so the cost
 *    calculation uses (completion + thinking) as the billed-output count.
 *    completion_cost_cents reflects the total output cost.
 *
 * Tests use constructor injection on both repository and provider — both are
 * optional dependencies on TrackedAIProvider. No module mocks needed.
 */

import {
  describe,
  it,
  expect,
  mock,
  spyOn,
  beforeEach,
  afterEach,
} from 'bun:test';
import { TrackedAIProvider } from '../ai-provider-tracked.service';
import { RECEIPT_SCAN_AI_ENDPOINT } from '../../config/ai-pricing.config';
import { requireModelPricing } from '../../config/ai-pricing.config';
import {
  getAIModelForFeature,
  TRACKED_AI_ENDPOINT_FEATURES,
} from '../../config/ai-model-policy.config';
import {
  AIProvider,
  type AIMessage,
  type CompletionConfig,
  type AIResponse,
  type ReasoningLevel,
} from '../../ai-providers';
import type {
  AIUsageRepository,
  AIUsageEntry,
  UserMonthlyUsage,
} from '../../../repositories/ai-usage.repository';

// Suppress logging noise during tests
let consoleLogSpy: ReturnType<typeof spyOn>;
let consoleWarnSpy: ReturnType<typeof spyOn>;
let consoleErrorSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  consoleLogSpy = spyOn(console, 'log').mockImplementation(() => {});
  consoleWarnSpy = spyOn(console, 'warn').mockImplementation(() => {});
  consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleLogSpy.mockRestore();
  consoleWarnSpy.mockRestore();
  consoleErrorSpy.mockRestore();
});

/**
 * Stub AIProvider that returns a fixed response. The base provider depends on
 * environment-specific clients (Gemini API key, etc.) which we don't want
 * touching the unit-test path; injecting this stub via the constructor keeps
 * the test self-contained.
 */
class StubAIProvider extends AIProvider {
  readonly providerId = 'stub';
  lastConfig: CompletionConfig | undefined;
  lastLevel: ReasoningLevel | undefined;
  constructor(private response: AIResponse) {
    super();
  }
  async getCompletion(
    _messages: AIMessage[],
    level: ReasoningLevel,
    config?: CompletionConfig,
  ): Promise<AIResponse> {
    this.lastLevel = level;
    this.lastConfig = config;
    return this.response;
  }
  getModelForLevel(_level: ReasoningLevel): string {
    return this.response.model;
  }
}

/**
 * Repository stub that captures recordUsage calls and lets each test configure
 * the monthly token usage AND the unified dollar-budget check. getCompletion
 * now runs the dollar budget gate first (primary cap), then the token limit
 * (secondary backstop), so both seams are stubbed here.
 */
function makeRepoStub(
  monthlyUsage: Partial<UserMonthlyUsage> = {},
  budget: {
    allowed?: boolean;
    usedCents?: number;
    remainingCents?: number;
    purchasedBalanceCents?: number;
    purchasedDrawnWindowCents?: number;
  } = {},
) {
  const defaults: UserMonthlyUsage = {
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalRequests: 0,
    totalCostCents: 0,
    promptCostCents: 0,
    completionCostCents: 0,
    textCostCents: 0,
    imageCostCents: 0,
    imageCount: 0,
  };
  // Monthly usage counts ALL metered AI (general + receipt/recipe scans).
  const baseMonthlyUsage: UserMonthlyUsage = { ...defaults, ...monthlyUsage };

  // The anniversary allowance window (D-002 fix): checks and usage sums all
  // run over this window rather than the calendar month.
  const windowStart = new Date('2026-07-15T00:00:00.000Z');
  const resetsAt = new Date('2026-08-15T00:00:00.000Z');
  const allowanceWindow = { anchor: windowStart, start: windowStart, resetsAt };

  // Unified dollar budget result. Defaults to "plenty left" so token-limit
  // tests exercise the token gate; set allowed:false to exercise the dollar gate.
  const allowed = budget.allowed ?? true;
  const budgetResult = {
    allowed,
    usedCents: budget.usedCents ?? (allowed ? 0 : 500),
    limitCents: 500,
    remainingCents: budget.remainingCents ?? (allowed ? 500 : 0),
    textCostCents: 0,
    imageCostCents: 0,
    requestCount: 0,
    imageCount: 0,
    purchasedBalanceCents: budget.purchasedBalanceCents ?? 0,
    purchasedDrawnWindowCents: budget.purchasedDrawnWindowCents ?? 0,
    windowStart,
    resetsAt,
  };

  const recordUsage = mock(
    async (_entry: AIUsageEntry): Promise<void> => undefined,
  );
  const getUserMonthlyUsage = mock(
    async (_userId: string, _windowStart?: Date) => baseMonthlyUsage,
  );
  const checkMonthlyBudget = mock(
    async (_userId: string, _limitCents: number) => budgetResult,
  );
  const getAllowanceWindow = mock(
    async (_userId: string, _now?: Date) => allowanceWindow,
  );

  const repo: Pick<
    AIUsageRepository,
    | 'recordUsage'
    | 'getUserMonthlyUsage'
    | 'checkMonthlyBudget'
    | 'getAllowanceWindow'
  > = {
    recordUsage,
    getUserMonthlyUsage,
    checkMonthlyBudget,
    getAllowanceWindow,
  };

  return {
    repo: repo as unknown as AIUsageRepository,
    recordUsage,
    getUserMonthlyUsage,
    checkMonthlyBudget,
    getAllowanceWindow,
  };
}

const TEST_USER_ID = '00000000-0000-0000-0000-000000000001';
const TEST_MESSAGES: AIMessage[] = [{ role: 'user', content: 'hello' }];
const ROUTED_BUDGET_CREATE_MODEL = getAIModelForFeature('budget-create');

describe('TrackedAIProvider — thinking tokens', () => {
  it('persists thinking_tokens separately AND folds them into the billed output cost', async () => {
    // Prices come from whichever model budget-create is routed to, so a
    // reviewed routing change cannot break a test about token accounting.
    // Fixture: 1,000 prompt + 200 completion + 50 thinking, so the billed
    // output is 250 and thinking is charged at the output rate.
    const pricing = requireModelPricing(ROUTED_BUDGET_CREATE_MODEL);
    const expectedPromptCents = (1000 * pricing.promptCentsPerMillion) / 1e6;
    const expectedCompletionCents =
      (250 * pricing.completionCentsPerMillion) / 1e6;
    const stubResponse: AIResponse = {
      content: '{}',
      tokens: { prompt: 1000, completion: 200, thinking: 50, total: 1250 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
      temperature: 0.7,
    };
    const provider = new StubAIProvider(stubResponse);
    const { repo, recordUsage } = makeRepoStub();
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await tracked.getCompletion(
      TEST_USER_ID,
      'budget-create',
      TEST_MESSAGES,
      'medium',
    );

    expect(recordUsage).toHaveBeenCalledTimes(1);
    const entry = recordUsage.mock.calls[0]![0] as AIUsageEntry;

    // thinking_tokens column gets its own dedicated value
    expect(entry.thinkingTokens).toBe(50);
    // completion_tokens column stays visible-output-only
    expect(entry.completionTokens).toBe(200);
    // total_tokens includes thinking
    expect(entry.totalTokens).toBe(1250);

    // Cost reflects completion + thinking billed at the output rate
    expect(entry.promptCostCents).toBeCloseTo(expectedPromptCents, 5);
    expect(entry.completionCostCents).toBeCloseTo(expectedCompletionCents, 5);
    expect(entry.totalCostCents).toBeCloseTo(
      expectedPromptCents + expectedCompletionCents,
      5,
    );
  });

  it('records zero thinking_tokens for non-thinking responses', async () => {
    // Sanity check: when the model didn't emit thinking, the billed-output
    // calculation is just `completion`, and thinking_tokens persists as 0.
    const stubResponse: AIResponse = {
      content: '{}',
      tokens: { prompt: 1000, completion: 200, thinking: 0, total: 1200 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
      temperature: 0.7,
    };
    const provider = new StubAIProvider(stubResponse);
    const { repo, recordUsage } = makeRepoStub();
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await tracked.getCompletion(
      TEST_USER_ID,
      'budget-create',
      TEST_MESSAGES,
      'medium',
    );

    const entry = recordUsage.mock.calls[0]![0] as AIUsageEntry;
    expect(entry.thinkingTokens).toBe(0);
    // 200 completion tokens at the routed model's output rate
    expect(entry.completionCostCents).toBeCloseTo(
      (200 *
        requireModelPricing(ROUTED_BUDGET_CREATE_MODEL)
          .completionCentsPerMillion) /
        1e6,
      5,
    );
  });

  it('uses the exact routed model as the accounting authority', async () => {
    const stubResponse: AIResponse = {
      content: '{}',
      tokens: { prompt: 100, completion: 100, thinking: 100, total: 300 },
      provider: 'gemini',
      model: 'gemini-7.0-future',
      temperature: 0.7,
    };
    const provider = new StubAIProvider(stubResponse);
    const { repo, recordUsage } = makeRepoStub();
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await tracked.getCompletion(
      TEST_USER_ID,
      'budget-create',
      TEST_MESSAGES,
      'medium',
    );

    const entry = recordUsage.mock.calls[0]![0] as AIUsageEntry;
    expect(provider.lastConfig?.model).toBe(ROUTED_BUDGET_CREATE_MODEL);
    expect(entry.model).toBe(ROUTED_BUDGET_CREATE_MODEL);
    expect(entry.totalCostCents).toBeGreaterThan(0);
    expect(entry.error).toBeUndefined();
  });

  it('throws and does not persist usage when the monthly limit is already exceeded', async () => {
    // Pre-condition: user has already burned through their monthly limit.
    // getCompletion should throw an HTTPException before calling the provider
    // or recording usage. Documents the existing behavior so the
    // thinking-tokens code path doesn't accidentally regress it.
    const stubResponse: AIResponse = {
      content: '{}',
      tokens: { prompt: 1, completion: 1, thinking: 1, total: 3 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
      temperature: 0.7,
    };
    const provider = new StubAIProvider(stubResponse);
    const providerSpy = spyOn(provider, 'getCompletion');
    const { repo, recordUsage } = makeRepoStub({ totalTokens: 999_999_999 });
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await expect(
      tracked.getCompletion(
        TEST_USER_ID,
        'budget-create',
        TEST_MESSAGES,
        'medium',
      ),
    ).rejects.toThrow(/Monthly AI usage limit reached/);

    expect(providerSpy).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });
});

describe('TrackedAIProvider — accepted feature routing', () => {
  it('passes every tracked feature exact selected model to the provider', async () => {
    for (const [endpoint, featureId] of Object.entries(
      TRACKED_AI_ENDPOINT_FEATURES,
    )) {
      const model = getAIModelForFeature(featureId);
      const response: AIResponse = {
        content: '{}',
        tokens: { prompt: 100, completion: 50, thinking: 0, total: 150 },
        provider: 'gemini',
        model,
      };
      const provider = new StubAIProvider(response);
      const { repo } = makeRepoStub();
      const tracked = new TrackedAIProvider(repo, provider, async () => true);

      await tracked.getCompletion(
        TEST_USER_ID,
        endpoint,
        TEST_MESSAGES,
        'high',
      );

      expect(provider.lastConfig?.model).toBe(model);
    }
  });

  it('leaves the reasoning-level fallback intact for an unregistered caller', async () => {
    const response: AIResponse = {
      content: '{}',
      tokens: { prompt: 100, completion: 50, thinking: 0, total: 150 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
    };
    const provider = new StubAIProvider(response);
    const { repo } = makeRepoStub();
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await tracked.getCompletion(
      TEST_USER_ID,
      'unregistered-compatibility-caller',
      TEST_MESSAGES,
      'high',
    );

    expect(provider.lastLevel).toBe('high');
    expect(provider.lastConfig?.model).toBeUndefined();
  });

  it('passes optional execution controls through to the provider', async () => {
    const response: AIResponse = {
      content: '{}',
      tokens: { prompt: 100, completion: 50, thinking: 0, total: 150 },
      provider: 'gemini',
      model: 'gemini-3.5-flash',
    };
    const provider = new StubAIProvider(response);
    const { repo } = makeRepoStub();
    const tracked = new TrackedAIProvider(repo, provider, async () => true);
    const controller = new AbortController();

    await tracked.getCompletion(
      TEST_USER_ID,
      'budget-create',
      TEST_MESSAGES,
      'high',
      0.2,
      undefined,
      { type: 'object' },
      undefined,
      8192,
      {
        maxOutputTokens: 2048,
        requestTimeoutMs: 30_000,
        retryTransientErrors: false,
        abortSignal: controller.signal,
      },
    );

    expect(provider.lastConfig).toMatchObject({
      model: ROUTED_BUDGET_CREATE_MODEL,
      temperature: 0.2,
      responseSchema: { type: 'object' },
      thinkingBudget: 8192,
      maxOutputTokens: 2048,
      requestTimeoutMs: 30_000,
      retryTransientErrors: false,
      abortSignal: controller.signal,
    });
  });
});

describe('TrackedAIProvider — tier-aware monthly token limit', () => {
  const okResponse: AIResponse = {
    content: '{}',
    tokens: { prompt: 100, completion: 50, thinking: 0, total: 150 },
    provider: 'gemini',
    model: 'gemini-3.5-flash',
    temperature: 0.2,
  };

  it('free users are capped at 100K general-AI tokens (premium would still pass)', async () => {
    const { repo, recordUsage } = makeRepoStub({ totalTokens: 150_000 });
    const provider = new StubAIProvider(okResponse);

    const freeTracked = new TrackedAIProvider(
      repo,
      provider,
      async () => false,
    );
    await expect(
      freeTracked.getCompletion(TEST_USER_ID, 'budget-create', TEST_MESSAGES),
    ).rejects.toThrow(/Monthly AI usage limit reached/);
    expect(recordUsage).not.toHaveBeenCalled();

    const premiumTracked = new TrackedAIProvider(
      repo,
      provider,
      async () => true,
    );
    const response = await premiumTracked.getCompletion(
      TEST_USER_ID,
      'budget-create',
      TEST_MESSAGES,
    );
    expect(response.requestId).toBeTruthy();
    expect(recordUsage).toHaveBeenCalledTimes(1);
  });

  it('premium users are capped at 1M general-AI tokens', async () => {
    const { repo, recordUsage } = makeRepoStub({ totalTokens: 1_000_000 });
    const tracked = new TrackedAIProvider(
      repo,
      new StubAIProvider(okResponse),
      async () => true,
    );
    await expect(
      tracked.getCompletion(TEST_USER_ID, 'budget-create', TEST_MESSAGES),
    ).rejects.toThrow(/Monthly AI usage limit reached/);
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it('getUserUsage reports the caller tier limit', async () => {
    const { repo } = makeRepoStub({ totalTokens: 50_000 });
    const freeTracked = new TrackedAIProvider(
      repo,
      new StubAIProvider(okResponse),
      async () => false,
    );
    const usage = await freeTracked.getUserUsage(TEST_USER_ID);
    expect(usage.limit).toBe(100_000);
    expect(usage.remaining).toBe(50_000);
    expect(usage.percentUsed).toBe(50);
  });

  it('getUserUsage carries the user-facing credit view and raw cents, never dollars (D7)', async () => {
    // Fractional cents happen (per-million-token pricing); the credit view
    // rounds a started credit UP and stays drift-free, while the raw cent
    // fields pass through untouched for internal diagnostics.
    const { repo } = makeRepoStub(
      {
        totalTokens: 1_000,
        totalCostCents: 123.4,
        promptCostCents: 100.15,
        completionCostCents: 23.25,
      },
      // The credit view now maps the BUDGET check's monthly-attributed spend
      // (which excludes purchased-credit draws, D8), not the raw usage sum.
      { usedCents: 123.4, purchasedBalanceCents: 500 },
    );
    const tracked = new TrackedAIProvider(
      repo,
      new StubAIProvider(okResponse),
      async () => true,
    );
    const usage = await tracked.getUserUsage(TEST_USER_ID);
    expect(usage.credits).toEqual({
      creditsUsed: 124,
      creditsLimit: 500,
      creditsRemaining: 376,
    });
    // The purchased rollover balance rides along for the combined meter.
    expect(usage.purchasedBalanceCents).toBe(500);
    expect(usage.purchasedDrawnWindowCents).toBe(0);
    expect(usage.costCents).toBe(123.4);
    expect(usage.promptCostCents).toBe(100.15);
    expect(usage.completionCostCents).toBe(23.25);
    // The dollar-float fields are gone: internal accounting is cents, the
    // user-facing unit is credits.
    expect(usage).not.toHaveProperty('costUSD');
    expect(usage).not.toHaveProperty('costPromptUSD');
    expect(usage).not.toHaveProperty('costCompletionUSD');
  });
});

describe('TrackedAIProvider — unified dollar budget (primary cap)', () => {
  const okResponse: AIResponse = {
    content: '{}',
    tokens: { prompt: 100, completion: 50, thinking: 0, total: 150 },
    provider: 'gemini',
    model: 'gemini-3.5-flash',
    temperature: 0.2,
  };

  it('blocks any endpoint when the unified dollar budget is spent, before the provider runs', async () => {
    // Token usage is trivial, but the dollar budget is exhausted: the dollar
    // gate (checked first) must throw before the provider is called.
    const { repo, recordUsage, checkMonthlyBudget } = makeRepoStub(
      { totalTokens: 10 },
      { allowed: false },
    );
    const provider = new StubAIProvider(okResponse);
    const providerSpy = spyOn(provider, 'getCompletion');
    const tracked = new TrackedAIProvider(repo, provider, async () => true);

    await expect(
      tracked.getCompletion(TEST_USER_ID, 'budget-create', TEST_MESSAGES),
    ).rejects.toThrow(/used all 500 of your monthly AI credits/);

    expect(checkMonthlyBudget).toHaveBeenCalled();
    expect(providerSpy).not.toHaveBeenCalled();
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it('blocks a receipt scan on the same dollar budget (scans are no longer decoupled)', async () => {
    // A receipt scan now draws the unified budget like any other endpoint, so
    // an exhausted budget blocks it too.
    const { repo, recordUsage } = makeRepoStub(
      { totalTokens: 10 },
      { allowed: false },
    );
    const tracked = new TrackedAIProvider(
      repo,
      new StubAIProvider(okResponse),
      async () => true,
    );

    await expect(
      tracked.getCompletion(
        TEST_USER_ID,
        RECEIPT_SCAN_AI_ENDPOINT,
        TEST_MESSAGES,
      ),
    ).rejects.toThrow(/used all 500 of your monthly AI credits/);
    expect(recordUsage).not.toHaveBeenCalled();
  });

  it('a receipt scan proceeds and is recorded when the budget has room', async () => {
    // Budget OK + tokens under the limit: the scan runs and is recorded for
    // cost analytics, counting toward the same unified budget.
    const { repo, recordUsage, checkMonthlyBudget } = makeRepoStub(
      { totalTokens: 10 },
      { allowed: true },
    );
    const tracked = new TrackedAIProvider(
      repo,
      new StubAIProvider(okResponse),
      async () => true,
    );

    const response = await tracked.getCompletion(
      TEST_USER_ID,
      RECEIPT_SCAN_AI_ENDPOINT,
      TEST_MESSAGES,
    );

    expect(response.requestId).toBeTruthy();
    expect(checkMonthlyBudget).toHaveBeenCalled();
    expect(recordUsage).toHaveBeenCalledTimes(1);
  });
});
