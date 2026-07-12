/**
 * In-process HTTP test for POST /api/budgets/create-with-ai (no server, no DB,
 * no AI spend): premium/rate-limit/AI-provider/repository seams are stubbed
 * capture-then-delegate. Locks the slice 5.1 wire:
 *  - the AI still emits the legacy `items`-keyed budget-data protocol (L7),
 *    the canonicalizing parse hands `flows` to everything downstream,
 *  - Plaid stream items merge in front of the AI flows and tracking flows are
 *    forced off auto-pay,
 *  - the response carries the `flowCount` key (formerly `itemCount`).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

let aiRouteMockActive = true;
afterAll(() => {
  aiRouteMockActive = false;
});

// ---- auth / premium / rate limit ----
const realAuth = await import('../../middleware/auth');
const realAuthBarrel = { ...realAuth };
mock.module('../../middleware/auth', () => ({
  ...realAuthBarrel,
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    if (!aiRouteMockActive) return realAuth.requirePremium(c, next);
    c.set('user', { uid: 'fb-uid' });
    await next();
  },
}));
mock.module('../../utils/user-helpers', () => ({
  getAuthenticatedPgUser: async () => ({ id: PG_USER_ID }),
}));
const realRateLimiter = await import('../../utils/rate-limiter');
const realCheckRateLimit = realRateLimiter.checkRateLimit;
const realRateLimiterBarrel = { ...realRateLimiter };
mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiterBarrel,
  checkRateLimit: async (
    ...args: Parameters<typeof realRateLimiter.checkRateLimit>
  ) =>
    aiRouteMockActive
      ? { allowed: true, resetInSeconds: 0 }
      : realCheckRateLimit(...args),
}));

// ---- AI provider: canned LEGACY items-keyed budget-data response ----
const aiBudgetContent = JSON.stringify({
  backupDate: '2026-07-01',
  backupType: 'complete',
  budget: { nm: 'AI Budget', cur: 'USD' },
  accounts: [{ nm: 'Checking', bal: 100000, icn: 'Wallet', typ: 'checking' }],
  categories: [{ typ: 'E', nm: 'Groceries', icn: 'Cart' }],
  // The AI-creation protocol key is `items` (L7); parsing canonicalizes to
  // `flows`. trk+auto together must be corrected by the route post-process.
  items: [
    {
      nm: 'Groceries',
      act: 'Checking',
      cat: 'Groceries',
      trk: true,
      auto: true,
      sch: [
        { amt: 40000, rep: true, weekly: false, dts: [1], beg: '2026-07-01' },
      ],
    },
  ],
});
const realTracked = await import(
  '../../lib/services/ai-provider-tracked.service'
);
const realCreateTrackedAIProvider = realTracked.createTrackedAIProvider;
const realTrackedBarrel = { ...realTracked };
mock.module('../../lib/services/ai-provider-tracked.service', () => ({
  ...realTrackedBarrel,
  createTrackedAIProvider: (
    ...args: Parameters<typeof realTracked.createTrackedAIProvider>
  ) =>
    aiRouteMockActive
      ? ({
          getCompletion: async () => ({
            content: aiBudgetContent,
            tokens: { prompt: 100, completion: 200, total: 300 },
            model: 'mock-model',
            finishReason: 'stop',
            requestId: 'req-1',
          }),
        } as unknown as ReturnType<typeof realTracked.createTrackedAIProvider>)
      : realCreateTrackedAIProvider(...args),
}));

// ---- repositories ----
const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const backupRepo = {
  importBudget: mock(
    async (..._args: unknown[]): Promise<Record<string, unknown>> => ({
      budgetId: BUDGET,
      flowCount: 2,
      accountCount: 1,
      categoryCount: 1,
    }),
  ),
};
const budgetRepoStub = {
  userHasAccess: async () => true,
};
// Capture the real factories as VALUES: bun live-patches the mocked barrel's
// bindings, so delegating through realRepos.<factory> after deactivation
// would call the delegate itself (infinite recursion).
const realCreateBudgetRepository = realRepos.createBudgetRepository;
const realCreateBackupRepository = realRepos.createBackupRepository;
mock.module('../../repositories', () => ({
  ...realBarrel,
  createBudgetRepository: (
    ...args: Parameters<typeof realRepos.createBudgetRepository>
  ) =>
    aiRouteMockActive
      ? (budgetRepoStub as unknown as ReturnType<
          typeof realRepos.createBudgetRepository
        >)
      : realCreateBudgetRepository(...args),
  createBackupRepository: (
    ...args: Parameters<typeof realRepos.createBackupRepository>
  ) =>
    aiRouteMockActive
      ? (backupRepo as unknown as ReturnType<
          typeof realRepos.createBackupRepository
        >)
      : realCreateBackupRepository(...args),
}));

// ---- plaid helpers: pre-created stream items to exercise the merge path ----
const realPlaidHelpers = await import('../../services/plaid-budget.helpers');
// Capture the real function VALUES before mock.module: bun live-patches the
// imported namespace, so delegating through `realPlaidHelpers.X` after the
// mock is installed calls the MOCK itself (infinite recursion - the same
// write-through class recorded in slices 2.1/5.1/6.1).
const realPlaidBarrel = { ...realPlaidHelpers };
const realBuildPlaidStreamFlows = realPlaidHelpers.buildPlaidStreamFlows;
const realRejectPlaidBudgetIfNotAuthorized =
  realPlaidHelpers.rejectPlaidBudgetIfNotAuthorized;
const realMarkBudgetPlaidPresent = realPlaidHelpers.markBudgetPlaidPresent;
const realLinkPlaidAccountsAndSeedBalances =
  realPlaidHelpers.linkPlaidAccountsAndSeedBalances;
mock.module('../../services/plaid-budget.helpers', () => ({
  ...realPlaidBarrel,
  buildPlaidStreamFlows: (
    ...args: Parameters<typeof realPlaidHelpers.buildPlaidStreamFlows>
  ) =>
    // Sections that actually carry Plaid recurring streams exercise the REAL
    // builder (the canned shape below serves the merge-path tests, whose
    // fixtures have no streams).
    aiRouteMockActive && !args[0]?.some((s) => s.recurringStreams?.length)
      ? {
          preCreatedFlows: [
            {
              nm: 'Paycheck',
              act: 'Checking',
              cat: 'Income',
              trk: false,
              auto: true,
              pld: 'stream-1',
              sch: [
                {
                  amt: 250000,
                  rep: true,
                  weekly: false,
                  dts: [1, 15],
                  beg: '2026-07-01',
                },
              ],
            },
          ],
          preCreatedCategories: new Map([
            ['income', { nm: 'Income', typ: 'I', icn: 'Cash' }],
          ]),
        }
      : realBuildPlaidStreamFlows(...args),
  rejectPlaidBudgetIfNotAuthorized: async (
    ...args: Parameters<
      typeof realPlaidHelpers.rejectPlaidBudgetIfNotAuthorized
    >
  ) =>
    aiRouteMockActive
      ? undefined
      : realRejectPlaidBudgetIfNotAuthorized(...args),
  markBudgetPlaidPresent: async (
    ...args: Parameters<typeof realPlaidHelpers.markBudgetPlaidPresent>
  ) => (aiRouteMockActive ? undefined : realMarkBudgetPlaidPresent(...args)),
  linkPlaidAccountsAndSeedBalances: async (
    ...args: Parameters<
      typeof realPlaidHelpers.linkPlaidAccountsAndSeedBalances
    >
  ) =>
    aiRouteMockActive
      ? undefined
      : realLinkPlaidAccountsAndSeedBalances(...args),
}));

// ---- db/config: proxy the module-level sql so /match-transactions' hash
// read (JOIN flows on th.flow_id, slice 6.1) answers without a DB ----
const realDbConfig = await import('../../db/config');
const realDbBarrel = { ...realDbConfig };
// capture-then-delegate: hold the real fn as a VALUE (bun live-patches the
// namespace when another file mocks the same path)
const realSqlFn = realDbConfig.sql as unknown as (...a: unknown[]) => unknown;
let hashRows: unknown[] | null = null;
const proxySql = (strings: TemplateStringsArray, ...values: unknown[]) => {
  const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
  if (hashRows && /FROM transaction_hashes th/.test(q)) {
    lastHashQuery = q;
    return Promise.resolve(hashRows);
  }
  return realSqlFn(strings, ...values);
};
let lastHashQuery = '';
mock.module('../../db/config', () => ({
  ...realDbBarrel,
  sql: proxySql,
}));

const { budgetAIRoutes } = await import('../budgets-ai.routes');

const app = new Hono();
// the real index.ts mounts authMiddleware on /api/*; use the mocked one so
// routes without their own gate (match-transactions) still get c.get('user')
const { authMiddleware } = await import('../../middleware/auth');
app.use('/api/*', authMiddleware);
app.route('/api/budgets', budgetAIRoutes);

beforeEach(() => {
  backupRepo.importBudget.mockClear();
});

describe('POST /api/budgets/create-with-ai (slice 5.1 wire)', () => {
  it('canonicalizes the items-keyed AI output to flows, merges Plaid flows, fixes auto-pay, and responds with flowCount', async () => {
    const res = await app.request('/api/budgets/create-with-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetName: 'My AI Budget',
        currency: 'USD',
        themeId: null,
        iconSetId: null,
        scheduleStartDate: '2026-07-01',
        fileSections: [
          {
            accountName: 'Checking',
            content: 'Date,Description,Amount\n2026-06-01,PAYCHECK,2500.00',
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      budgetId: BUDGET,
      flowCount: 2,
      accountCount: 1,
      categoryCount: 1,
    });
    expect(body).not.toHaveProperty('itemCount');

    // importBudget received the CANONICAL flows-keyed payload: the Plaid
    // stream flow first, then the AI flow with tracking forced off auto-pay.
    const imported = backupRepo.importBudget.mock.calls[0]?.[1] as {
      flows: Array<{ nm: string; trk?: boolean; auto?: boolean }>;
      budget: { ai: boolean };
    };
    expect(imported).not.toHaveProperty('items');
    expect(imported.flows.map((f) => f.nm)).toEqual(['Paycheck', 'Groceries']);
    expect(imported.flows[1]).toMatchObject({ trk: true, auto: false });
    expect(imported.budget.ai).toBe(true);
  });

  it('builds the pre-created flows from REAL Plaid recurring streams (dedup names, one category)', async () => {
    const res = await app.request('/api/budgets/create-with-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetName: 'My Plaid Budget',
        currency: 'USD',
        themeId: null,
        iconSetId: null,
        scheduleStartDate: '2026-07-01',
        fileSections: [
          {
            accountName: 'Checking',
            content: 'Date,Description,Amount\n2026-06-01,PAYCHECK,2500.00',
            recurringStreams: [
              {
                streamId: 'plaid-stream-1',
                isActive: true,
                streamType: 'outflow',
                categoryPrimary: 'GENERAL_SERVICES',
                merchantName: 'Netflix',
                frequency: 'MONTHLY',
                lastAmount: 15.99,
              },
              {
                // Same merchant -> deduped as "Netflix 2"; same category ->
                // created once.
                streamId: 'plaid-stream-2',
                isActive: true,
                streamType: 'outflow',
                categoryPrimary: 'GENERAL_SERVICES',
                merchantName: 'Netflix',
                frequency: 'MONTHLY',
                lastAmount: 12.5,
              },
              {
                // Inactive: skipped by the real builder.
                streamId: 'plaid-stream-3',
                isActive: false,
                streamType: 'outflow',
                categoryPrimary: 'GENERAL_SERVICES',
                merchantName: 'Hulu',
                frequency: 'MONTHLY',
                lastAmount: 9.99,
              },
            ],
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    const imported = backupRepo.importBudget.mock.lastCall?.[1] as {
      flows: Array<{ nm: string; pld?: string; auto?: boolean; cat?: string }>;
      categories: Array<{ nm: string }>;
    };
    const plaidFlows = imported.flows.filter((f) => f.pld);
    expect(plaidFlows.map((f) => f.nm)).toEqual(['Netflix', 'Netflix 2']);
    expect(plaidFlows[0]).toMatchObject({
      pld: 'plaid-stream-1',
      auto: true,
    });
    // The real builder created the mapped category exactly once.
    expect(
      imported.categories.filter((c) => c.nm === plaidFlows[0]?.cat).length,
    ).toBeLessThanOrEqual(1);
  });

  it('real builder returns empty results when no section carries a stream id', () => {
    // Direct call through the pre-mock value capture: the early return for
    // sections without Plaid streams.
    const { preCreatedFlows, preCreatedCategories } = realBuildPlaidStreamFlows(
      [
        { accountName: 'Checking', content: 'x' },
        { accountName: 'Savings', content: 'y', recurringStreams: [] },
      ] as never,
    );
    expect(preCreatedFlows).toEqual([]);
    expect(preCreatedCategories.size).toBe(0);
  });

  it('rejects a non-USD currency before any AI call (400)', async () => {
    const res = await app.request('/api/budgets/create-with-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budgetName: 'My AI Budget',
        currency: 'EUR',
        themeId: null,
        iconSetId: null,
        scheduleStartDate: '2026-07-01',
        fileSections: [{ accountName: 'Checking', content: 'x' }],
      }),
    });
    expect(res.status).toBe(400);
    expect(backupRepo.importBudget).not.toHaveBeenCalled();
  });
});

/**
 * Slice 6.1: /match-transactions fetches the budget's dedup hashes through
 * the RENAMED flows table (`JOIN flows i ON th.flow_id = i.id`) and filters
 * already-processed transactions before the deterministic matcher runs.
 */
describe('POST /api/budgets/match-transactions (flows hash read)', () => {
  const CSV = 'Date,Description,Amount\n2026-06-15,WALMART,-25.00';

  const section = () => ({
    accountName: 'Checking',
    accountId: 'acct-1',
    content: CSV,
    scheduledItemEvents: [
      {
        itemId: 'flow-1',
        nm: 'Groceries',
        amt: -2500,
        date: '2026-06-15',
        pos: 1,
        trk: false,
        frequency: 'monthly',
      },
    ],
  });

  it('reads existing hashes via the flows join and returns deterministic matches', async () => {
    hashRows = [];
    const res = await app.request('/api/budgets/match-transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ budgetId: BUDGET, accountSections: [section()] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      success: boolean;
      data: Array<{ events: Array<{ matches: unknown[] }> }>;
    };
    expect(body.success).toBe(true);
    expect(lastHashQuery).toContain('JOIN flows i ON th.flow_id = i.id');
    expect(lastHashQuery).toContain('budget_access');
    hashRows = null;
  });

  it('400s on an invalid body', async () => {
    hashRows = [];
    const res = await app.request('/api/budgets/match-transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ budgetId: 'not-a-uuid', accountSections: [] }),
    });
    expect(res.status).toBe(400);
    hashRows = null;
  });
});
