/**
 * Unit tests for the Sync proposal job orchestration (slice S4): E8's
 * cost-proportionality short-circuits (zero residue and cache hits make NO
 * AI call), the E1 retryable-failure contract (AI errors and rejected
 * responses fail retryably, never degrade), the credits-blocked
 * classification, single-flight per budget (the durable migration-128 claim:
 * one job per budget across ANY number of concurrent triggers), the stale-job
 * reaper on the status read, and the SSE event stream.
 *
 * Dependencies are swapped through `receiptBudgetSyncDeps` (the deps-holder
 * seam) - never mock.module, which is process-global and leaks across the
 * pinned-order suite (D-034/D-035). Every swapped field is restored. The job
 * repository is an in-memory fake honoring the real claim/reap contract; the
 * REAL SQL semantics (atomic claim, RLS, reap horizon) are proven against
 * the live database in integration-tests/receipt-sync-job.test.ts.
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { HTTPException } from 'hono/http-exception';
import {
  receiptBudgetSyncDeps,
  triggerReceiptSync,
  getReceiptSyncStatus,
  gatherSyncBuildContext,
  SYNC_FAILED_MESSAGE,
  SYNC_INVALID_RESPONSE_MESSAGE,
} from '../receipt-budget-sync.service';
import type { ReceiptSyncPhase } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ReportFacts } from '../receipt-reports.compute';
import type { ExistingStructure } from '../receipt-budget-structure';
import type { SyncRuleLite } from '../receipt-budget-residue.core';
import type { CachedReceiptBudgetBuild } from '../../repositories/receipt-sync-rule.repository';

// --- fixtures ---------------------------------------------------------------

const BUDGET = 'b1';
const USER = 'u1';
const OPTIONS = { firebaseUid: 'fb-u1', correlationId: 'corr-1' };

function receipt(
  id: string,
  date: string,
  totalCents: number,
  merchant = 'FRESHMART',
): ReportFacts['receipts'][number] {
  return {
    id,
    date,
    merchant,
    merchantDisplay: merchant === 'FRESHMART' ? 'Fresh Mart' : merchant,
    totalCents,
    cur: 'USD',
  };
}

/** Lineless FRESHMART receipts: one residue merchant, no residue products. */
const defaultFacts: ReportFacts = {
  receipts: [
    receipt('r1', '2026-08-01', 4000),
    receipt('r2', '2026-07-10', 1000),
    receipt('r3', '2026-06-20', 2000),
    receipt('r4', '2026-05-05', 3000),
    // Covered by a stored routing rule: never in the residue/prompt.
    receipt('r5', '2026-08-01', 99900, 'KROGER'),
  ],
  lines: [],
};

const defaultStructure: ExistingStructure = {
  categories: [{ id: 'c-food', nm: 'Food', typ: 'E', parentId: null }],
  flows: [],
};

const defaultRules: SyncRuleLite[] = [
  { kind: 'M', key: 'KROGER', flowId: 'f-exist', source: 'M' },
];

const VALID_RESPONSE = JSON.stringify({
  newCategories: [{ name: 'Groceries', parentExisting: 0, parentNew: 0 }],
  flows: [
    {
      name: 'Fresh Mart',
      existingCategory: 0,
      newCategory: 1,
      cadence: 'monthly',
      amountBasis: 'variable',
    },
  ],
  merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
  productRules: [],
});

// --- controllable fakes -----------------------------------------------------

interface PublishedEvent {
  op: 'progress' | 'complete';
  data: Record<string, unknown>;
}

let facts: ReportFacts;
let structure: ExistingStructure;
let rules: SyncRuleLite[];
let cache: Map<string, CachedReceiptBudgetBuild>;
let events: PublishedEvent[];
let completions: Array<{
  endpoint: string;
  messages: Array<{ role: string; content: string }>;
  level: string;
  quotaEvent: unknown;
}>;
let usageErrors: Array<{ requestId: string; error: string }>;
let completionImpl: () => Promise<{ content: string; model: string }>;
let storeCalls: number;

/**
 * In-memory stand-in for the migration-128 job rows, honoring the real
 * repository contract: `claim` refuses while a live (non-stale) running row
 * exists, reclaims failed/stale rows; `reapStale` flips an aged running row
 * to a retryable failure; the job's writes are scoped to the claim token.
 * `stale` simulates started_at past the max-runtime horizon.
 */
interface FakeJobRow {
  jobId: string;
  state: 'R' | 'F';
  phase: ReceiptSyncPhase;
  error: string | null;
  blocked: 'credits' | null;
  stale: boolean;
}
let jobRows: Map<string, FakeJobRow>;
let jobSeq = 0;

const fakeJobRepo = {
  claim: async (_pgUserId: string, budgetId: string) => {
    const row = jobRows.get(budgetId);
    if (row && row.state === 'R' && !row.stale) return null;
    jobSeq += 1;
    const jobId = `job-${jobSeq}`;
    jobRows.set(budgetId, {
      jobId,
      state: 'R',
      phase: 'evidence',
      error: null,
      blocked: null,
      stale: false,
    });
    return jobId;
  },
  getJob: async (_pgUserId: string, budgetId: string) => {
    const row = jobRows.get(budgetId);
    if (!row) return null;
    return {
      state: row.state === 'F' ? ('failed' as const) : ('running' as const),
      phase: row.phase,
      error: row.error,
      blocked: row.blocked,
    };
  },
  reapStale: async (budgetId: string, error: string) => {
    const row = jobRows.get(budgetId);
    if (!row || row.state !== 'R' || !row.stale) return 0;
    row.state = 'F';
    row.error = error;
    row.blocked = null;
    return 1;
  },
  setPhase: async (jobId: string, phase: ReceiptSyncPhase) => {
    for (const row of jobRows.values()) {
      if (row.jobId === jobId && row.state === 'R') row.phase = phase;
    }
  },
  completeJob: async (jobId: string) => {
    for (const [key, row] of jobRows) {
      if (row.jobId === jobId) jobRows.delete(key);
    }
  },
  failJob: async (jobId: string, error: string, blocked: 'credits' | null) => {
    for (const row of jobRows.values()) {
      if (row.jobId === jobId) {
        row.state = 'F';
        row.error = error;
        row.blocked = blocked;
      }
    }
  },
};

const originals = { ...receiptBudgetSyncDeps };

beforeEach(() => {
  jobRows = new Map();
  facts = defaultFacts;
  structure = defaultStructure;
  rules = defaultRules;
  cache = new Map();
  events = [];
  completions = [];
  usageErrors = [];
  storeCalls = 0;
  completionImpl = async () => ({
    content: VALID_RESPONSE,
    model: 'fake-pro',
  });

  receiptBudgetSyncDeps.fetchReportFacts = (async () =>
    facts) as typeof receiptBudgetSyncDeps.fetchReportFacts;
  receiptBudgetSyncDeps.fetchBudgetStructure = (async () =>
    structure) as typeof receiptBudgetSyncDeps.fetchBudgetStructure;
  receiptBudgetSyncDeps.getSql = (() =>
    undefined) as unknown as typeof receiptBudgetSyncDeps.getSql;
  receiptBudgetSyncDeps.createReceiptSyncJobRepository = ((..._args: never[]) =>
    fakeJobRepo) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncJobRepository;
  receiptBudgetSyncDeps.createReceiptSyncRuleRepository = ((
    ..._args: never[]
  ) => ({
    getRules: async () => rules,
    getCachedBuild: async (_u: string, _b: string, hash: string) =>
      cache.get(hash) ?? null,
    storeCachedBuild: async (
      _u: string,
      _b: string,
      hash: string,
      model: string,
      result: CachedReceiptBudgetBuild['result'],
    ) => {
      storeCalls += 1;
      cache.set(hash, { residueHash: hash, model, result });
    },
  })) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncRuleRepository;
  receiptBudgetSyncDeps.createProductMappingRepository = ((
    ..._args: never[]
  ) => ({
    getMappings: async () => [],
  })) as unknown as typeof receiptBudgetSyncDeps.createProductMappingRepository;
  receiptBudgetSyncDeps.createReceiptRepository = ((..._args: never[]) => ({
    publishSyncEvent: async (
      op: 'progress' | 'complete',
      _pgUserId: string,
      _budgetId: string,
      data: Record<string, unknown>,
    ) => {
      events.push({ op, data });
    },
  })) as unknown as typeof receiptBudgetSyncDeps.createReceiptRepository;
  receiptBudgetSyncDeps.createTrackedAIProvider = ((..._args: never[]) => ({
    getCompletion: async (
      _userId: string,
      endpoint: string,
      messages: Array<{ role: string; content: string }>,
      level: string,
      _temperature?: number,
      _correlationId?: string,
      _schema?: Record<string, unknown>,
      quotaEvent?: unknown,
    ) => {
      completions.push({ endpoint, messages, level, quotaEvent });
      const result = await completionImpl();
      return { ...result, requestId: 'req-1' };
    },
    updateUsageError: async (requestId: string, error: string) => {
      usageErrors.push({ requestId, error });
    },
  })) as unknown as typeof receiptBudgetSyncDeps.createTrackedAIProvider;
});

afterEach(() => {
  Object.assign(receiptBudgetSyncDeps, originals);
});

async function waitFor(
  condition: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('waitFor timed out');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const terminal = () =>
  events.find((event) => event.op === 'complete')?.data as
    | Record<string, unknown>
    | undefined;

// --- tests ------------------------------------------------------------------

describe('successful build', () => {
  test('calls the model once, caches the result, publishes ready', async () => {
    const { started } = await triggerReceiptSync(USER, BUDGET, OPTIONS);
    expect(started).toBe(true);
    await waitFor(() => terminal() !== undefined);

    expect(completions).toHaveLength(1);
    expect(completions[0].endpoint).toBe('receipt-budget-build');
    expect(completions[0].level).toBe('high');
    // The credit meter event rides on the tracked call (D7 surface).
    expect(completions[0].quotaEvent).toMatchObject({ firebaseUid: 'fb-u1' });
    expect(storeCalls).toBe(1);
    expect(terminal()).toMatchObject({ state: 'ready' });
    expect(events.map((event) => event.op)).toEqual([
      'progress',
      'progress',
      'progress',
      'complete',
    ]);
    // The durable job row is gone: any instance now answers from the cache.
    expect(jobRows.get(BUDGET)).toBeUndefined();

    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('ready');
    expect(status.proposal?.model).toBe('fake-pro');
    expect(status.proposal?.flows).toHaveLength(1);
    // The E6 amount from the fixture evidence: avg(5000, 2000) over the two
    // covered monthly periods (earliest 2026-05-05 leaves period 3 partial).
    expect(status.proposal?.flows[0].amountCents).toBe(3500);
    expect(status.evidence).toEqual({
      receipts: 5,
      residueMerchants: 1,
      residueProducts: 0,
    });
    // Update mode (S6) rides on the cached-build path too; the fixture
    // structure has no flows, so the diff is empty.
    expect(status.proposal?.update).toEqual({
      amountRevisions: [],
      obsoleteFlows: [],
    });
    // The S7 history preview rides on every assembled flow. Exact values are
    // pinned clock-free in the apply-core and sync-core tests; here the
    // invariant: never more resolvable periods than backdated events.
    const history = status.proposal?.flows[0].history;
    expect(history).toBeDefined();
    expect(history!.resolvedPeriods).toBeLessThanOrEqual(
      history!.backdatedEvents,
    );
  });

  test('E2E_STUB_BUILD=1: the stub replaces the model call, validated and cached', async () => {
    process.env.E2E_STUB_BUILD = '1';
    try {
      await triggerReceiptSync(USER, BUDGET, OPTIONS);
      await waitFor(() => terminal() !== undefined);
      // No tracked provider call: no credits drawn, no network.
      expect(completions).toHaveLength(0);
      // The stub result went through the REAL validator and cache path.
      expect(storeCalls).toBe(1);
      expect(terminal()).toMatchObject({ state: 'ready' });
      const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
      expect(status.state).toBe('ready');
      expect(status.proposal?.model).toBe('e2e-stub-build');
      expect(status.proposal?.flows.map((f) => f.name)).toEqual(['Fresh Mart']);
    } finally {
      delete process.env.E2E_STUB_BUILD;
    }
  });

  test('residue-only invocation: covered merchants never reach the prompt', async () => {
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    const prompt = completions[0].messages
      .map((message) => message.content)
      .join('\n');
    expect(prompt).toContain('Fresh Mart');
    expect(prompt).not.toContain('KROGER');
  });
});

describe('E8 short-circuits (no AI call, no credits)', () => {
  test('zero residue: completes ready immediately', async () => {
    rules = [
      ...defaultRules,
      { kind: 'M', key: 'FRESHMART', flowId: 'f-exist', source: 'M' },
    ];
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(completions).toHaveLength(0);
    expect(storeCalls).toBe(0);
    expect(terminal()).toMatchObject({ state: 'ready' });

    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('ready');
    expect(status.proposal?.model).toBeNull();
    expect(status.proposal?.flows).toEqual([]);
  });

  test('zero-residue status carries the update-mode diff from DURABLE rules (S6)', async () => {
    // Every merchant is ruled to a real monthly flow: zero residue, and the
    // flow's routed evidence recomputes its amount on the E6 basis.
    structure = {
      categories: [{ id: 'c-food', nm: 'Food', typ: 'E', parentId: null }],
      flows: [
        {
          id: 'f-exist',
          nm: 'Groceries',
          catId: 'c-food',
          schedules: [
            {
              id: 's-groc',
              amt: 5000,
              repeating: true,
              weekly: false,
              intervalEvery: null,
              monthlyDatesCount: 1,
            },
          ],
        },
      ],
    };
    rules = [
      { kind: 'M', key: 'KROGER', flowId: 'f-exist', source: 'M' },
      { kind: 'M', key: 'FRESHMART', flowId: 'f-exist', source: 'M' },
    ];
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('ready');
    expect(status.proposal?.flows).toEqual([]);
    // Anchor 2026-08-01; two covered months: (07-01, 08-01] = 4000 + 1000 +
    // 99900, (06-01, 07-01] = 2000; avg 53450 -> ceil 53500 vs standing 5000.
    expect(status.proposal?.update).toEqual({
      amountRevisions: [
        {
          flowId: 'f-exist',
          flowName: 'Groceries',
          categoryId: 'c-food',
          categoryName: 'Food',
          scheduleId: 's-groc',
          cadence: 'monthly',
          currentAmountCents: 5000,
          proposedAmountCents: 53500,
          basis: {
            receipts: 5,
            firstDate: '2026-05-05',
            lastDate: '2026-08-01',
            coveredPeriods: 2,
            periodTotalsCents: [104900, 2000],
            observedTotalCents: 109900,
          },
        },
      ],
      obsoleteFlows: [],
    });
  });

  test('zero-residue status flags a cadence-quiet flow as obsolete (E9)', async () => {
    // GYM's evidence stops two full months before the budget's newest
    // receipt; FRESHMART keeps the recency anchor alive.
    facts = {
      receipts: [
        receipt('r-live', '2026-08-08', 5000),
        receipt('r-g2', '2026-06-01', 6000, 'GYM'),
        receipt('r-g1', '2026-05-01', 6000, 'GYM'),
      ],
      lines: [],
    };
    structure = {
      categories: [{ id: 'c-bills', nm: 'Bills', typ: 'E', parentId: null }],
      flows: [
        {
          id: 'f-gym',
          nm: 'Gym',
          catId: 'c-bills',
          schedules: [
            {
              id: 's-gym',
              amt: 6000,
              repeating: true,
              weekly: false,
              intervalEvery: null,
              monthlyDatesCount: 1,
            },
          ],
        },
        {
          id: 'f-fresh',
          nm: 'Fresh Mart',
          catId: 'c-bills',
          schedules: [
            {
              id: 's-fresh',
              amt: 5000,
              repeating: true,
              weekly: false,
              intervalEvery: null,
              monthlyDatesCount: 1,
            },
          ],
        },
      ],
    };
    rules = [
      { kind: 'M', key: 'FRESHMART', flowId: 'f-fresh', source: 'M' },
      { kind: 'M', key: 'GYM', flowId: 'f-gym', source: 'M' },
    ];
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('ready');
    expect(
      status.proposal?.update.obsoleteFlows.map((flow) => flow.flowId),
    ).toEqual(['f-gym']);
    expect(status.proposal?.update.obsoleteFlows[0]).toMatchObject({
      cadence: 'monthly',
      lastReceiptDate: '2026-06-01',
      quietPeriods: 2,
    });
  });

  test('repeat sync with identical input is a cache hit: model called once', async () => {
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(completions).toHaveLength(1);

    events = [];
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(completions).toHaveLength(1); // still one: cache hit
    expect(storeCalls).toBe(1);
    expect(terminal()).toMatchObject({ state: 'ready' });
  });
});

describe('E1 retryable failures', () => {
  test('an AI error fails retryably and the status says so', async () => {
    completionImpl = async () => {
      throw new Error('socket hang up');
    };
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({
      state: 'failed',
      error: SYNC_FAILED_MESSAGE,
    });

    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('failed');
    expect(status.retryable).toBe(true);
    expect(status.blocked).toBeNull();
    expect(status.error).toBe(SYNC_FAILED_MESSAGE);
  });

  test('a credits 429 is classified as blocked (the purchase surface)', async () => {
    completionImpl = async () => {
      throw new HTTPException(429, {
        message: "You've used all 500 of your monthly AI credits.",
      });
    };
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({
      state: 'failed',
      blocked: 'credits',
    });
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('failed');
    expect(status.blocked).toBe('credits');
    expect(status.error).toContain('credits');
  });

  test('a rejected response records the reason and fails retryably, never degrades', async () => {
    completionImpl = async () => ({
      content: JSON.stringify({
        newCategories: [],
        flows: [],
        merchantRules: [], // missing the required merchant rule
        productRules: [],
      }),
      model: 'fake-pro',
    });
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(usageErrors).toHaveLength(1);
    expect(usageErrors[0].error).toContain('Build response rejected');
    expect(storeCalls).toBe(0); // nothing cached: reject, never degrade
    expect(terminal()).toMatchObject({
      state: 'failed',
      error: SYNC_INVALID_RESPONSE_MESSAGE,
    });
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.retryable).toBe(true);
  });

  test('a crash while gathering evidence fails retryably (outer catch)', async () => {
    receiptBudgetSyncDeps.fetchReportFacts = (async () => {
      throw new Error('db down');
    }) as typeof receiptBudgetSyncDeps.fetchReportFacts;
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({
      state: 'failed',
      error: SYNC_FAILED_MESSAGE,
    });
    // The durable row records the retryable failure for EVERY instance.
    expect(jobRows.get(BUDGET)).toMatchObject({
      state: 'F',
      error: SYNC_FAILED_MESSAGE,
      blocked: null,
    });
  });

  test('a failing SSE publish never fails the job (best-effort events)', async () => {
    receiptBudgetSyncDeps.createReceiptRepository = ((..._args: never[]) => ({
      publishSyncEvent: async (
        op: 'progress' | 'complete',
        _pgUserId: string,
        _budgetId: string,
        data: Record<string, unknown>,
      ) => {
        if (op === 'progress') throw new Error('redis unavailable');
        events.push({ op, data });
      },
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptRepository;
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({ state: 'ready' });
    expect(completions).toHaveLength(1);
    expect(storeCalls).toBe(1);
  });

  test('a failing durable phase write never kills the paid job (best-effort marker)', async () => {
    receiptBudgetSyncDeps.createReceiptSyncJobRepository = ((
      ..._args: never[]
    ) => ({
      ...fakeJobRepo,
      setPhase: async () => {
        throw new Error('db blip');
      },
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncJobRepository;
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    // The model call ran and the result cached: a progress-breadcrumb write
    // failure must never abort a call the user is paying for.
    expect(terminal()).toMatchObject({ state: 'ready' });
    expect(completions).toHaveLength(1);
    expect(storeCalls).toBe(1);
  });

  test('a failing failure-state write still publishes the terminal event (reaper converges)', async () => {
    completionImpl = async () => {
      throw new Error('socket hang up');
    };
    receiptBudgetSyncDeps.createReceiptSyncJobRepository = ((
      ..._args: never[]
    ) => ({
      ...fakeJobRepo,
      failJob: async () => {
        throw new Error('db down');
      },
    })) as unknown as typeof receiptBudgetSyncDeps.createReceiptSyncJobRepository;
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    // The SSE terminal still reaches clients (no unhandled throw), and the
    // stuck 'running' row is left for the status reaper to flip.
    expect(terminal()).toMatchObject({
      state: 'failed',
      error: SYNC_FAILED_MESSAGE,
    });
    expect(jobRows.get(BUDGET)?.state).toBe('R');
  });

  test('a retry after a failure clears the failure and can succeed', async () => {
    completionImpl = async () => {
      throw new Error('transient');
    };
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);

    completionImpl = async () => ({
      content: VALID_RESPONSE,
      model: 'fake-pro',
    });
    events = [];
    await triggerReceiptSync(USER, BUDGET, OPTIONS);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({ state: 'ready' });
    expect((await getReceiptSyncStatus(USER, BUDGET, OPTIONS)).state).toBe(
      'ready',
    );
  });
});

describe('single flight + running status', () => {
  test('a second trigger while running joins the job (one model call)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    completionImpl = async () => {
      await gate;
      return { content: VALID_RESPONSE, model: 'fake-pro' };
    };

    const first = await triggerReceiptSync(USER, BUDGET, OPTIONS);
    expect(first.started).toBe(true);
    await waitFor(() => completions.length === 1);

    const second = await triggerReceiptSync(USER, BUDGET, OPTIONS);
    expect(second.started).toBe(false);

    const running = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(running.state).toBe('running');
    expect(running.phase).toBe('model');

    release();
    await waitFor(() => terminal() !== undefined);
    expect(completions).toHaveLength(1);
  });

  test('different budgets run independently', async () => {
    const first = await triggerReceiptSync(USER, BUDGET, OPTIONS);
    const other = await triggerReceiptSync(USER, 'b2', OPTIONS);
    expect(first.started).toBe(true);
    expect(other.started).toBe(true);
    await waitFor(
      () => events.filter((event) => event.op === 'complete').length === 2,
    );
  });

  test('CONCURRENT triggers claim exactly one job (the atomic claim, E8 double-spend guard)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    completionImpl = async () => {
      await gate;
      return { content: VALID_RESPONSE, model: 'fake-pro' };
    };
    // Both triggers race the same budget (a deploy-overlap re-tap, or two
    // co-members): the claim admits exactly one; the other joins.
    const results = await Promise.all([
      triggerReceiptSync(USER, BUDGET, OPTIONS),
      triggerReceiptSync(USER, BUDGET, OPTIONS),
    ]);
    expect(results.filter((r) => r.started)).toHaveLength(1);
    release();
    await waitFor(() => terminal() !== undefined);
    // One job, one model call, one spend.
    expect(completions).toHaveLength(1);
  });
});

describe('stale-job reaping (crashed instance)', () => {
  test('the status read reaps a stale running row to a retryable failure', async () => {
    jobRows.set(BUDGET, {
      jobId: 'job-stranded',
      state: 'R',
      phase: 'model',
      error: null,
      blocked: null,
      stale: true, // started_at past the max-runtime horizon
    });
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('failed');
    expect(status.retryable).toBe(true);
    expect(status.error).toBe(SYNC_FAILED_MESSAGE);
    expect(status.blocked).toBeNull();
    expect(jobRows.get(BUDGET)?.state).toBe('F');
  });

  test('a live running row is NOT reaped: the status stays running with its phase', async () => {
    jobRows.set(BUDGET, {
      jobId: 'job-live',
      state: 'R',
      phase: 'finalize',
      error: null,
      blocked: null,
      stale: false,
    });
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('running');
    expect(status.phase).toBe('finalize');
  });

  test('a stale running row is reclaimable: the next trigger starts a fresh job', async () => {
    jobRows.set(BUDGET, {
      jobId: 'job-stranded',
      state: 'R',
      phase: 'model',
      error: null,
      blocked: null,
      stale: true,
    });
    const { started } = await triggerReceiptSync(USER, BUDGET, OPTIONS);
    expect(started).toBe(true);
    await waitFor(() => terminal() !== undefined);
    expect(terminal()).toMatchObject({ state: 'ready' });
    expect(jobRows.get(BUDGET)).toBeUndefined();
  });
});

describe('structure presence on the status (the already-collecting notice)', () => {
  test('built is true whenever the budget has any structure', async () => {
    // The default fixture structure carries one category (no flows yet).
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('idle');
    expect(status.built).toBe(true);
  });

  test('built is false on a bare receipts-first container, true once flows exist', async () => {
    structure = { categories: [], flows: [] };
    const collecting = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(collecting.built).toBe(false);

    structure = {
      categories: [],
      flows: [{ id: 'f1', nm: 'Groceries', catId: 'c1', schedules: [] }],
    };
    const built = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(built.built).toBe(true);
  });

  test('a running answer leaves built unknown (null): the fast path reads no structure', async () => {
    jobRows.set(BUDGET, {
      jobId: 'job-live',
      state: 'R',
      phase: 'model',
      error: null,
      blocked: null,
      stale: false,
    });
    const status = await getReceiptSyncStatus(USER, BUDGET, OPTIONS);
    expect(status.state).toBe('running');
    expect(status.built).toBeNull();
  });
});

describe('default deps are the real implementations (D-034 seam contract)', () => {
  // The deps holder's defaults must call through to the LIVE module bindings
  // (that is the whole point of the call-time wrappers) - a wrong default
  // would make every swapped-in-test behavior a lie in production.
  // Factories construct without touching the DB; the fetch wrappers run
  // against a stub sql tag. The tracked-provider assertion checks the
  // interface, not the class: another suite in the shared pinned-order
  // process legitimately mock.modules that module, and the wrapper's
  // contract is "delegate to whatever the live binding is".
  test('factories construct the real classes and getSql returns the shared client', async () => {
    const { sql } = await import('../../db/config');
    const { ReceiptSyncJobRepository } = await import(
      '../../repositories/receipt-sync-job.repository'
    );
    const { ReceiptSyncRuleRepository } = await import(
      '../../repositories/receipt-sync-rule.repository'
    );
    const { ProductMappingRepository } = await import(
      '../../repositories/product-mapping.repository'
    );
    const { ReceiptRepository } = await import(
      '../../repositories/receipt.repository'
    );
    expect(originals.getSql()).toBe(sql);
    expect(originals.createReceiptSyncJobRepository()).toBeInstanceOf(
      ReceiptSyncJobRepository,
    );
    expect(originals.createReceiptSyncRuleRepository()).toBeInstanceOf(
      ReceiptSyncRuleRepository,
    );
    expect(originals.createProductMappingRepository()).toBeInstanceOf(
      ProductMappingRepository,
    );
    expect(originals.createReceiptRepository()).toBeInstanceOf(
      ReceiptRepository,
    );
    // Interface-only check: another suite in the shared process
    // mock.modules the tracked provider (its stub exposes just
    // getCompletion), and the wrapper's contract is "delegate to the live
    // binding" - so this is the strongest order-independent assertion.
    const tracked = originals.createTrackedAIProvider();
    expect(typeof tracked.getCompletion).toBe('function');
  });

  test('the fetch wrappers call through to the real fetchers', async () => {
    const stubSql = ((..._args: unknown[]) =>
      Promise.resolve([])) as unknown as Parameters<
      typeof originals.fetchReportFacts
    >[2];
    expect(await originals.fetchReportFacts(USER, BUDGET, stubSql)).toEqual({
      receipts: [],
      lines: [],
    });
    expect(await originals.fetchBudgetStructure(USER, BUDGET, stubSql)).toEqual(
      { categories: [], flows: [] },
    );
  });
});

describe('system context (no firebaseUid)', () => {
  test('the model call omits the quota meter event and still completes', async () => {
    await triggerReceiptSync(USER, BUDGET, { correlationId: 'corr-2' });
    await waitFor(() => terminal() !== undefined);
    expect(completions).toHaveLength(1);
    expect(completions[0].quotaEvent).toBeUndefined();
    expect(terminal()).toMatchObject({ state: 'ready' });
  });
});

describe('gatherSyncBuildContext', () => {
  test('hash is stable for identical state and changes with new evidence', async () => {
    const a = await gatherSyncBuildContext(USER, BUDGET, OPTIONS);
    const b = await gatherSyncBuildContext(USER, BUDGET, OPTIONS);
    expect(a.residueHash).toBe(b.residueHash);

    facts = {
      ...defaultFacts,
      receipts: [
        ...defaultFacts.receipts,
        receipt('r6', '2026-08-02', 500, 'NEWSHOP'),
      ],
    };
    const c = await gatherSyncBuildContext(USER, BUDGET, OPTIONS);
    expect(c.residueHash).not.toBe(a.residueHash);
  });
});
