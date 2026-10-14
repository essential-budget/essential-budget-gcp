/**
 * In-process HTTP tests for the compare-budget analyze route
 * (Item -> Flow rename, slice 2.1): the handler now loads budget parents
 * through createFlowRepository and adapts them with the Flow-named
 * toCompareBudgetFlow/CompareBudgetFlow wrappers; the route path, response
 * keys renamed with the protocol in slice 5.1 (newFlows/flowId); the
 * deterministic dataHash INPUT keys stay byte-identical (L6).
 * Drives BOTH branches that consume the adapter: the Plaid-deterministic
 * path and the file-upload promptOnly path (no AI spend either way).
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  mock,
  setSystemTime,
} from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type { PlaidAnalysisTransaction } from '../../services/plaid-budget.helpers';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';

const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateFlowRepository = realRepos.createFlowRepository;
const realCreateCategoryRepository = realRepos.createCategoryRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const storedFlow = {
  id: FLOW,
  bgt: BUDGET,
  nm: 'Groceries',
  act: ACC,
  cat: 'cat-1',
  trk: false,
  bnk: null,
  plaidStreamId: null,
  sort: 100,
  auto: false,
  upd: '2026-07-01T12:00:00.000Z',
  ver: 1,
  sch: [{ id: 'sch-1', amt: 2500, rep: true, weekly: false, evy: 1 }],
};

const flowRepo = {
  findByBudgetId: mock(async () => [storedFlow]),
};
const categoryRepo = {
  findByBudgetId: mock(async () => [
    { id: 'cat-1', nm: 'Food', typ: 'E', children: [] },
  ]),
};

// Controllable Plaid link state: >0 active linked accounts routes to the
// deterministic path (when no file transactions are uploaded).
let activeLinkedAccountCount = 0;
// When true, the Plaid sync yields nothing (no linked data to analyze).
let plaidDataNull = false;
// The stored transactions the stubbed Plaid sync returns (R004 pass-through).
let plaidRecentTransactions: PlaidAnalysisTransaction[] = [];
/** Every telemetry payload the (mocked) recorder received, in call order. */
const telemetryCalls: unknown[] = [];

/** A once-seen Google purchase, stored with its identity (migration 156). */
function storedTransaction(
  overrides: Partial<PlaidAnalysisTransaction> = {},
): PlaidAnalysisTransaction {
  return {
    budgetAccountId: ACC,
    accountName: 'Checking',
    plaidTransactionId: 'tx-google',
    streamId: null,
    date: new Date('2026-06-20T00:00:00.000Z'),
    description: 'Google',
    amount: -1999,
    merchantName: 'Google',
    counterparties: [{ name: 'Google', type: 'merchant' }],
    paymentPayee: null,
    paymentPayer: null,
    categoryPrimary: 'GENERAL_SERVICES',
    identityCaptured: true,
    ...overrides,
  };
}

// Capture-then-spread the REAL module so this process-global mock does not
// starve later test files (budgets-ai imports more of this module's surface).
const realPlaidHelpers = await import('../../services/plaid-budget.helpers');
const realPlaidHelpersBarrel = { ...realPlaidHelpers };
mock.module('../../services/plaid-budget.helpers', () => ({
  ...realPlaidHelpersBarrel,
  rejectPlaidBudgetIfNotAuthorized: (async (...args: never[]) =>
    routeMockActive
      ? undefined
      : (
          realPlaidHelpersBarrel.rejectPlaidBudgetIfNotAuthorized as (
            ...a: never[]
          ) => unknown
        )(
          ...args,
        )) as typeof realPlaidHelpersBarrel.rejectPlaidBudgetIfNotAuthorized,
  getBudgetPlaidLinkState: (async (...args: never[]) =>
    routeMockActive
      ? { activeLinkedAccountCount }
      : (
          realPlaidHelpersBarrel.getBudgetPlaidLinkState as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realPlaidHelpersBarrel.getBudgetPlaidLinkState,
  // Gated on routeMockActive like every other stub in this barrel: an
  // ungated stub here is process-global, so the service's own suite
  // (plaid-analysis-sync.test.ts) would call this canned shape instead of the
  // real function and pass on nothing (D-034/D-035 class).
  syncPlaidDataForAnalysis: (async (...args: never[]) =>
    routeMockActive
      ? plaidDataNull
        ? null
        : {
            analysisStreams: [],
            recentTransactions: plaidRecentTransactions,
            accountSections: [],
            promptStreams: [],
            accountIdToName: new Map([[ACC, 'Checking']]),
            syncStatus: {
              oldestTransactionDate: new Date('2026-01-01T12:00:00.000Z'),
              newestTransactionDate: new Date('2026-07-01T12:00:00.000Z'),
              recurringSyncSucceededForAllItems: true,
              transactionSyncSucceededForAllItems: true,
            },
          }
      : (
          realPlaidHelpersBarrel.syncPlaidDataForAnalysis as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realPlaidHelpersBarrel.syncPlaidDataForAnalysis,
}));

const realTelemetry = {
  ...(await import('../../services/compare-budget.telemetry')),
};
mock.module('../../services/compare-budget.telemetry', () => ({
  ...realTelemetry,
  recordCompareBudgetInvocation: ((...args: never[]) =>
    routeMockActive
      ? void telemetryCalls.push(args[0])
      : (
          realTelemetry.recordCompareBudgetInvocation as (
            ...a: never[]
          ) => unknown
        )(...args)) as typeof realTelemetry.recordCompareBudgetInvocation,
}));

// AI-consuming paths: premium gate + tracked provider. Capture-then-delegate
// so the stubs cannot leak into later test files (bun mock.module live-patches
// already-imported namespaces).
// Value-capture before mock.module (bun live-patches the namespace; see the
// plaid-helpers note in budgets-ai-create-route.test.ts).
const realSubscription = await import(
  '../../lib/services/subscription.service'
);
const realCreateSubscriptionService =
  realSubscription.createSubscriptionService;
const realSubscriptionBarrel = { ...realSubscription };
let subscriptionIsPremium = true;
mock.module('../../lib/services/subscription.service', () => ({
  ...realSubscriptionBarrel,
  createSubscriptionService: (
    ...args: Parameters<typeof realSubscription.createSubscriptionService>
  ) =>
    routeMockActive
      ? ({
          getSubscriptionStatus: async () => ({
            isPremium: subscriptionIsPremium,
            tier: subscriptionIsPremium ? 'premium' : 'free',
          }),
        } as unknown as ReturnType<
          typeof realSubscription.createSubscriptionService
        >)
      : realCreateSubscriptionService(...args),
}));

let aiResponseContent: string | null = null;
/** Every message list handed to the (mocked) AI provider, in call order. */
const capturedMessages: Array<Array<{ role: string; content: string }>> = [];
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
    routeMockActive
      ? ({
          getCompletion: async (
            _pgUserId: string,
            _feature: string,
            messages: Array<{ role: string; content: string }>,
          ) => {
            capturedMessages.push(messages);
            return { content: aiResponseContent };
          },
        } as unknown as ReturnType<typeof realTracked.createTrackedAIProvider>)
      : realCreateTrackedAIProvider(...args),
}));

const realRateLimiter = { ...(await import('../../utils/rate-limiter')) };
mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiter,
  checkRateLimit: ((
    ...args: Parameters<typeof realRateLimiter.checkRateLimit>
  ) =>
    routeMockActive
      ? Promise.resolve({ allowed: true } as never)
      : realRateLimiter.checkRateLimit(
          ...args,
        )) as typeof realRateLimiter.checkRateLimit,
  RATE_LIMITS: new Proxy(realRateLimiter.RATE_LIMITS, {
    get: (target, prop, receiver) =>
      routeMockActive
        ? { windowMs: 1000, max: 5 }
        : Reflect.get(target, prop, receiver),
  }) as typeof realRateLimiter.RATE_LIMITS,
}));

const realUserHelpers = { ...(await import('../../utils/user-helpers')) };
mock.module('../../utils/user-helpers', () => ({
  ...realUserHelpers,
  getAuthenticatedPgUser: ((...args: never[]) =>
    routeMockActive
      ? Promise.resolve({ id: PG_USER_ID } as never)
      : (realUserHelpers.getAuthenticatedPgUser as (...a: never[]) => unknown)(
          ...args,
        )) as typeof realUserHelpers.getAuthenticatedPgUser,
}));

const realDb = await import('../../db/config');
// The handler's raw sql is used for the budget_access gate and (file path)
// the accounts lookup - dispatch on the query text.
const analyzeStubSql = (strings: TemplateStringsArray) => {
  const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
  // NOTE: the accounts lookup ALSO contains a budget_access EXISTS
  // subquery, so it must be matched first.
  if (/FROM accounts a/.test(q))
    return Promise.resolve([{ id: ACC, name: 'Checking' }]);
  if (/FROM budget_access ba/.test(q))
    return Promise.resolve([{ permission: 'owner' }]);
  return Promise.resolve([]);
};
mock.module('../../db/config', () => ({
  sql: new Proxy(realDb.sql, {
    apply: (target, thisArg, args) =>
      routeMockActive
        ? analyzeStubSql(args[0] as TemplateStringsArray)
        : Reflect.apply(target, thisArg, args as never[]),
    get: (target, prop, receiver) =>
      routeMockActive ? undefined : Reflect.get(target, prop, receiver),
  }),
  transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
    routeMockActive
      ? cb(() => Promise.resolve([]))
      : realDb.transaction(async (tx) => cb(tx)),
  checkConnection: async () =>
    routeMockActive ? true : realDb.checkConnection(),
  closeConnection: async () =>
    routeMockActive ? undefined : realDb.closeConnection(),
}));

const delegatingFlowFactory = (
  ...args: Parameters<typeof realCreateFlowRepository>
) =>
  routeMockActive
    ? (flowRepo as unknown as ReturnType<typeof realCreateFlowRepository>)
    : realCreateFlowRepository(...args);
const delegatingCategoryFactory = (
  ...args: Parameters<typeof realCreateCategoryRepository>
) =>
  routeMockActive
    ? (categoryRepo as unknown as ReturnType<
        typeof realCreateCategoryRepository
      >)
    : realCreateCategoryRepository(...args);

mock.module('../../repositories', () => ({
  ...realBarrel,
  createFlowRepository: delegatingFlowFactory,
  createCategoryRepository: delegatingCategoryFactory,
}));

const { budgetAnalyzeRoutes } = await import('../budget-analyze.routes');

const app = new Hono();
// The parent budgets router applies auth; mount directly and inject the user.
app.use('*', async (c: Context, next: Next) => {
  c.set('user', { uid: 'fb-uid' });
  await next();
});
app.route('/api/budgets', budgetAnalyzeRoutes);

beforeEach(() => {
  // Keep the June transaction fixtures recent regardless of the wall clock.
  setSystemTime(new Date('2026-07-01T12:00:00.000Z'));
  activeLinkedAccountCount = 0;
  plaidDataNull = false;
  plaidRecentTransactions = [];
  telemetryCalls.length = 0;
  subscriptionIsPremium = true;
  capturedMessages.length = 0;
  flowRepo.findByBudgetId.mockClear();
  categoryRepo.findByBudgetId.mockClear();
});

afterEach(() => {
  setSystemTime();
});

describe('POST /api/budgets/:budgetId/analyze (Flow repository + adapters, legacy wire)', () => {
  it('plaid-deterministic path adapts flows via toCompareBudgetFlow and returns the legacy shape', async () => {
    activeLinkedAccountCount = 1;
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      updates: unknown[];
      removals: unknown[];
      analysisPath: string;
    };
    // Legacy response keys intact; the deterministic compute ran over the
    // CompareBudgetFlow-adapted budget parents.
    expect(body.analysisPath).toBe('plaid-deterministic');
    expect(Array.isArray(body.newFlows)).toBe(true);
    expect(flowRepo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET);
  });

  it('file path builds the AI prompt from Flow-loaded parents and hands it to the provider', async () => {
    aiResponseContent = JSON.stringify({
      newFlows: [],
      updates: [],
      removals: [],
      summary: 'ok',
    });
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-06-30',
            description: 'PLUTO GYM MEMBERSHIP',
            amount: -9999,
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      dataHash: string;
      analysisPath: string;
    };
    expect(body.analysisPath).toBe('file-hybrid');
    expect(body.dataHash).toHaveLength(16);
    expect(flowRepo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET);
    // The prompt the provider receives embeds the budget parent loaded
    // through the Flow repository and the uploaded transaction, grouped
    // under its account. This is the only place the prompt is observable:
    // the route never returns it.
    expect(capturedMessages).toHaveLength(1);
    const userMessage = capturedMessages[0].find((m) => m.role === 'user');
    expect(userMessage?.content).toContain('Groceries');
    expect(userMessage?.content).toContain('PLUTO GYM MEMBERSHIP');
    expect(userMessage?.content).toContain('Checking');
  });

  it('the file path is Premium: a free user gets 403 and no AI call', async () => {
    subscriptionIsPremium = false;
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-06-30',
            description: 'PLUTO GYM MEMBERSHIP',
            amount: -9999,
          },
        ],
      }),
    });
    expect(res.status).toBe(403);
    expect(capturedMessages).toHaveLength(0);
  });

  it('a promptOnly query no longer returns the prompt: it is ignored and the AI runs', async () => {
    aiResponseContent = JSON.stringify({
      newFlows: [],
      updates: [],
      removals: [],
      summary: 'ok',
    });
    const res = await app.request(
      `/api/budgets/${BUDGET}/analyze?promptOnly=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: [
            {
              accountName: 'Checking',
              date: '2026-06-30',
              description: 'PLUTO GYM MEMBERSHIP',
              amount: -9999,
            },
          ],
        }),
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty('prompt');
    expect(capturedMessages).toHaveLength(1);
  });

  it('rejects a malformed budget id (400) before touching repositories', async () => {
    const res = await app.request('/api/budgets/not-a-uuid/analyze', {
      method: 'POST',
    });
    expect(res.status).toBe(400);
    expect(flowRepo.findByBudgetId).not.toHaveBeenCalled();
  });

  it('file-hybrid full analysis keeps AI new-flow detection but REPLACES updates/removals with the deterministic compute over the Flow adapters', async () => {
    // AI dutifully suggests an update + removal for the stored flow; the
    // file-hybrid branch must throw both away (deterministic replacement:
    // no 6-month stability evidence and < 90 days of upload coverage).
    aiResponseContent = JSON.stringify({
      newFlows: [
        {
          nm: 'Pluto Gym',
          bnk: 'PLUTO GYM',
          act: 'Checking',
          amt: 9999,
          freq: 'monthly',
          typ: 'E',
          reason: 'Recurring gym charge',
        },
      ],
      updates: [
        {
          flowId: FLOW,
          currentAmt: 2500,
          suggestedAmt: 5000,
          reason: 'AI guess that must be replaced',
        },
      ],
      removals: [{ flowId: FLOW, reason: 'AI guess that must be replaced' }],
      summary: 'Found 1 new charge, 1 amount increase, 1 inactive flow',
    });

    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-06-30',
            description: 'PLUTO GYM MEMBERSHIP',
            amount: -9999,
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: Array<{ nm: string }>;
      updates: unknown[];
      removals: unknown[];
      analysisPath: string;
    };
    expect(body.analysisPath).toBe('file-hybrid');
    expect(body.newFlows.map((n) => n.nm)).toEqual(['Pluto Gym']);
    expect(body.updates).toEqual([]);
    expect(body.removals).toEqual([]);
  });

  it.each([
    ['2026-09-27T00:00:00.000Z', false], // 89 days of coverage
    ['2026-09-28T00:00:00.000Z', true], // Exactly 90 days
    ['2026-10-14T00:00:00.000Z', true], // Original CI failure date
  ] as const)(
    'file-hybrid inactivity honors the 90-day boundary at %s',
    async (now, shouldRemove) => {
      setSystemTime(new Date(now));
      aiResponseContent = JSON.stringify({
        newFlows: [],
        updates: [],
        removals: [],
        summary: 'No AI suggestions',
      });
      const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: [
            {
              accountName: 'Checking',
              date: '2026-06-30',
              description: 'PLUTO GYM MEMBERSHIP',
              amount: -9999,
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        analysisPath: string;
        removals: Array<{ flowId: string; reason: string }>;
      };
      expect(body.analysisPath).toBe('file-hybrid');
      expect(body.removals).toEqual(
        shouldRemove
          ? [
              {
                flowId: FLOW,
                reason: 'No matching transactions in the last 90 days',
              },
            ]
          : [],
      );
    },
  );

  it('pure AI path drops results for unknown flow ids and keeps valid non-stream-linked removals', async () => {
    const UNKNOWN = '44444444-4444-4444-8444-444444444444';
    aiResponseContent = JSON.stringify({
      newFlows: [],
      updates: [
        {
          flowId: UNKNOWN,
          currentAmt: 100,
          suggestedAmt: 200,
          reason: 'Unknown flow - must be filtered out',
        },
      ],
      removals: [
        { flowId: FLOW, reason: 'No matching transactions' },
        { flowId: UNKNOWN, reason: 'Unknown flow - must be filtered out' },
      ],
      summary: 'Found 1 inactive flow',
    });

    // No file upload, no active Plaid link -> pure AI (legacy) path.
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      updates: unknown[];
      removals: Array<{ flowId: string }>;
      analysisPath: string;
    };
    expect(body.analysisPath).toBe('ai');
    // validFlowIds filter dropped the unknown update entirely...
    expect(body.updates).toEqual([]);
    // ...and kept only the removal that names a real, non-stream-linked flow.
    expect(body.removals.map((r) => r.flowId)).toEqual([FLOW]);
  });
});

describe('analyze early-return branches (empty newFlows envelopes)', () => {
  it('deterministic path returns the no-linked-data envelope when the Plaid sync yields nothing', async () => {
    activeLinkedAccountCount = 1;
    plaidDataNull = true;
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      summary: string;
      analysisPath: string;
    };
    expect(body.newFlows).toEqual([]);
    expect(body.summary).toBe('No bank accounts linked to this budget.');
    expect(body.analysisPath).toBe('plaid-deterministic');
  });

  it('deterministic hashOnly returns the dataHash with an empty newFlows envelope', async () => {
    activeLinkedAccountCount = 1;
    const res = await app.request(
      `/api/budgets/${BUDGET}/analyze?hashOnly=true`,
      { method: 'POST' },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      dataHash: string;
      analysisPath: string;
    };
    expect(body.newFlows).toEqual([]);
    expect(body.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(body.analysisPath).toBe('plaid-deterministic');
  });

  it('pure AI path without any Plaid data returns the no-linked-data envelope', async () => {
    plaidDataNull = true;
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      summary: string;
      analysisPath: string;
    };
    expect(body.newFlows).toEqual([]);
    expect(body.summary).toBe('No bank accounts linked to this budget.');
    expect(body.analysisPath).toBe('ai');
  });

  it('file path with an empty transaction upload returns the nothing-to-analyze envelope', async () => {
    const res = await app.request(`/api/budgets/${BUDGET}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactions: [] }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      summary: string;
      analysisPath: string;
    };
    expect(body.newFlows).toEqual([]);
    expect(body.summary).toBe('No new transactions to analyze.');
    expect(body.analysisPath).toBe('file-hybrid');
  });

  it('file-path hashOnly returns the prompt dataHash with an empty newFlows envelope', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/analyze?hashOnly=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: [
            {
              date: '2026-06-15',
              description: 'NETFLIX',
              amount: -15.99,
              accountName: 'Checking',
            },
          ],
        }),
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      newFlows: unknown[];
      dataHash: string;
      analysisPath: string;
    };
    expect(body.newFlows).toEqual([]);
    expect(body.dataHash).toMatch(/^[0-9a-f]{16}$/);
    expect(body.analysisPath).toBe('file-hybrid');
  });
});

describe('first occurrences (R004)', () => {
  type AnalyzeBody = {
    firstOccurrences?: Array<{ txId: string; nm: string; act: string }>;
    firstOccurrencesTruncated?: boolean;
    summary: string;
    dataHash?: string;
    analysisPath: string;
  };
  const analyze = async (query = '', init: RequestInit = {}) => {
    const res = await app.request(`/api/budgets/${BUDGET}/analyze${query}`, {
      method: 'POST',
      ...init,
    });
    expect(res.status).toBe(200);
    return (await res.json()) as AnalyzeBody;
  };

  it('the deterministic path passes stored transactions through and returns the once-seen list', async () => {
    activeLinkedAccountCount = 1;
    plaidRecentTransactions = [storedTransaction()];
    const body = await analyze();
    expect(body.analysisPath).toBe('plaid-deterministic');
    // Identity and the Plaid id reached the compute unmapped: the row is
    // keyed by merchant_name and carries the Plaid transaction id.
    expect(body.firstOccurrences).toEqual([
      expect.objectContaining({
        txId: 'tx-google',
        nm: 'Google',
        act: 'Checking',
      }),
    ]);
    expect(body).not.toHaveProperty('firstOccurrencesTruncated');
    expect(body.summary).toContain('1 payment seen once');
    expect(telemetryCalls).toEqual([
      expect.objectContaining({
        path: 'plaid-deterministic',
        hasResults: true,
        // The stored Groceries flow has no matching payment: one removal.
        findingCounts: {
          new: 0,
          update: 0,
          removal: 1,
          firstOccurrence: 1,
        },
      }),
    ]);
  });

  it('a transaction added inside the window changes the dataHash', async () => {
    activeLinkedAccountCount = 1;
    plaidRecentTransactions = [storedTransaction()];
    const before = await analyze('?hashOnly=true');
    plaidRecentTransactions = [
      storedTransaction(),
      storedTransaction({ plaidTransactionId: 'tx-new' }),
    ];
    const after = await analyze('?hashOnly=true');
    expect(after.dataHash).not.toBe(before.dataHash);
    // Stamping an existing transaction with a stream changes it too.
    plaidRecentTransactions = [storedTransaction({ streamId: 'stream-1' })];
    const streamed = await analyze('?hashOnly=true');
    expect(streamed.dataHash).not.toBe(before.dataHash);
  });

  it('an in-place change to a stored transaction changes the dataHash; identical data keeps it', async () => {
    activeLinkedAccountCount = 1;
    plaidRecentTransactions = [storedTransaction()];
    const before = await analyze('?hashOnly=true');
    plaidRecentTransactions = [storedTransaction()];
    expect((await analyze('?hashOnly=true')).dataHash).toBe(before.dataHash);
    // Plaid modified the amount of the same transaction id.
    plaidRecentTransactions = [storedTransaction({ amount: -2499 })];
    const modified = await analyze('?hashOnly=true');
    expect(modified.dataHash).not.toBe(before.dataHash);
    // A re-sync captured the identity of a row stored before migration 156.
    plaidRecentTransactions = [storedTransaction({ identityCaptured: false })];
    const uncaptured = await analyze('?hashOnly=true');
    expect(uncaptured.dataHash).not.toBe(before.dataHash);
  });

  it('hashOnly and the no-data envelope carry no first occurrences', async () => {
    activeLinkedAccountCount = 1;
    plaidRecentTransactions = [storedTransaction()];
    expect(await analyze('?hashOnly=true')).not.toHaveProperty(
      'firstOccurrences',
    );
    plaidDataNull = true;
    expect(await analyze()).not.toHaveProperty('firstOccurrences');
  });

  it('the AI path strips first occurrences a model injects, and reports none', async () => {
    plaidRecentTransactions = [storedTransaction()];
    aiResponseContent = JSON.stringify({
      newFlows: [],
      updates: [],
      removals: [],
      summary: 'ok',
      firstOccurrences: [
        {
          txId: 'injected',
          nm: 'Injected',
          act: 'Checking',
          amt: 100,
          typ: 'E',
          date: '2026-06-01',
          reason: 'x',
        },
      ],
      firstOccurrencesTruncated: true,
    });
    const body = await analyze();
    expect(body.analysisPath).toBe('ai');
    expect(body).not.toHaveProperty('firstOccurrences');
    expect(body).not.toHaveProperty('firstOccurrencesTruncated');
    expect(telemetryCalls).toEqual([
      expect.objectContaining({
        path: 'ai',
        findingCounts: expect.objectContaining({ firstOccurrence: 0 }),
      }),
    ]);
  });

  it('the file path never returns first occurrences', async () => {
    aiResponseContent = JSON.stringify({
      newFlows: [],
      updates: [],
      removals: [],
      summary: 'ok',
      firstOccurrences: [],
    });
    const body = await analyze('', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactions: [
          {
            accountName: 'Checking',
            date: '2026-06-30',
            description: 'ONE OFF PURCHASE',
            amount: -9999,
          },
        ],
      }),
    });
    expect(body.analysisPath).toBe('file-hybrid');
    expect(body).not.toHaveProperty('firstOccurrences');
  });
});
