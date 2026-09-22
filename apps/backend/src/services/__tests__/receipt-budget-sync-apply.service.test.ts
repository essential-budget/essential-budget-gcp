/**
 * Unit tests for the sync APPLY orchestration (slice S5; E5/E7/E8): the real
 * service runs against a canned tagged-template `tx` and stubbed factories
 * via the deps holder (the AtomicOperations D-035 pattern), so every
 * decision the coordinator makes is driven here without module mocks:
 *
 * - the cached-build guard (409) and the request/proposal coherence 400s;
 * - structure creation: new category + flow at the proposed cadence with
 *   tracking ON and the backdated schedule, adoption of an existing
 *   same-name flow (idempotent re-apply), skip reasons;
 * - durable verdicts: accepted-AI sync rules (merchant route/skip, product
 *   skip), product mappings with source 'A', user-precedence skips;
 * - the backfill composition: attach-then-post-then-resolve ordering,
 *   balance-inert engine options, per-receipt provenance snapshots, only
 *   fully past periods resolved (current stays open), out-of-cap evidence
 *   dropped.
 *
 * Real DB semantics (RLS, engine dedup, undo, actual history rows) are
 * proven in `integration-tests/receipt-budget-sync-apply.test.ts`.
 */

import { describe, test, expect, afterEach, mock } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
const {
  applyReceiptSyncProposal,
  receiptSyncApplyDeps,
  _resetSyncAppliesForTesting,
} = await import('../receipt-budget-sync-apply.service');
// The shared paying-account helper reads its own deps holder.
const { receiptBudgetApplyDeps } = await import(
  '../receipt-budget-apply.helpers'
);
const { ReceiptProposalApplyError } = await import(
  '../../errors/receipt.errors'
);
import type { ValidatedReceiptBudgetBuild } from '../receipt-budget-build.core';
import type { ReportFacts } from '../receipt-reports.compute';

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const EXISTING_FLOW = '33333333-3333-4333-8333-333333333333';
const TODAY = '2026-08-08';

// --- canned SQL --------------------------------------------------------------

interface Matcher {
  when: (text: string) => boolean;
  rows: () => unknown[];
}

function fakeSqlTag(matchers: Matcher[]): {
  tag: postgres.TransactionSql;
  queries: string[];
} {
  const queries: string[] = [];
  const tag = (strings: TemplateStringsArray): Promise<unknown[]> => {
    const text = strings.join(' ');
    queries.push(text);
    const matcher = matchers.find((m) => m.when(text));
    return Promise.resolve(matcher ? matcher.rows() : []);
  };
  return { tag: tag as unknown as postgres.TransactionSql, queries };
}

const budgetLock: Matcher = {
  when: (t) => t.includes('FOR UPDATE OF b'),
  rows: () => [{ id: BUDGET }],
};
const emptySorts: Matcher = {
  when: (t) => t.includes('MAX(c.sort_order)'),
  rows: () => [{ cat_max: 99, flow_max: 99, account_max: 99 }],
};
const noResolvedPositions: Matcher = {
  when: (t) => t.includes('schedule_resolved_positions'),
  rows: () => [],
};

// --- fixtures ---------------------------------------------------------------

/** The cached validated build the whole suite applies. */
function cannedBuild(): ValidatedReceiptBudgetBuild {
  return {
    newCategories: [
      {
        index: 1,
        name: 'Groceries',
        parentCategoryId: null,
        parentNewIndex: null,
      },
    ],
    flows: [
      {
        index: 1,
        name: 'Fresh Mart',
        categoryId: null,
        newCategoryIndex: 1,
        cadence: 'monthly',
        amountBasis: 'variable',
      },
    ],
    rules: [
      {
        kind: 'merchant',
        key: 'FRESHMART',
        existingFlowId: null,
        newFlowIndex: 1,
      },
      {
        kind: 'merchant',
        key: 'ONEOFF',
        existingFlowId: null,
        newFlowIndex: null,
      },
      {
        kind: 'product',
        key: 'sofa',
        existingFlowId: null,
        newFlowIndex: null,
      },
      {
        kind: 'product',
        key: 'milk',
        existingFlowId: EXISTING_FLOW,
        newFlowIndex: null,
      },
    ],
  };
}

/** Lineless FRESHMART receipts across May..Aug (monthly grid, today Aug 8). */
function cannedFacts(): ReportFacts {
  const receipt = (id: string, date: string, totalCents: number) => ({
    id,
    date,
    merchant: 'FRESHMART',
    merchantDisplay: 'Fresh Mart',
    totalCents,
    cur: 'USD',
  });
  return {
    receipts: [
      receipt('r-may', '2026-05-05', 3000),
      receipt('r-jun', '2026-06-20', 2000),
      receipt('r-jul', '2026-07-10', 1000),
      receipt('r-aug', '2026-08-01', 4000),
    ],
    lines: [],
  };
}

/** Calculator events for the created flow: May..Aug monthly periods. */
function cannedEvents(flowId: string, schId = 'sch-new') {
  const event = (pos: number, start: string, end: string) => ({
    schId,
    pos,
    sts: 'S',
    payOn: new Date(`${start}T12:00:00Z`),
    dueOn: new Date(`${start}T12:00:00Z`),
    periodStart: start,
    periodEnd: end,
    item: { id: flowId },
  });
  return [
    event(1, '2026-05-01', '2026-05-31'),
    event(2, '2026-06-01', '2026-06-30'),
    event(3, '2026-07-01', '2026-07-31'),
    event(4, '2026-08-01', '2026-08-31'),
  ];
}

/** The chain row the update-mode verification query returns (a clean plain
 * monthly chain unless overridden). */
function cannedChainRow(overrides: Record<string, unknown> = {}) {
  return {
    schedule_id: 's-rev',
    amount: 5000,
    is_repeating: true,
    is_weekly: false,
    interval_every: 1,
    start_date: new Date('2026-01-01T12:00:00Z'),
    has_end: false,
    end_date: null,
    starting_position: null,
    flow_id: 'f-rev',
    flow_name: 'Utilities',
    sort_order: 7,
    schedule_count: 1,
    monthly_dates: [1],
    weekly_days: [],
    ...overrides,
  };
}

interface StubOverrides {
  cached?: ValidatedReceiptBudgetBuild | null;
  structureFlows?: Array<{
    id: string;
    nm: string;
    catId: string;
    schedules: [];
  }>;
  structureCategories?: Array<{
    id: string;
    nm: string;
    typ: 'I' | 'E' | 'T';
    parentId: string | null;
  }>;
  mappings?: Array<{ prod: string; flowId: string }>;
  upsertAiRuleReturns?: null | 'row';
  facts?: ReportFacts;
  /** Simulate "no transactions landed" for the explicit-resolve branch. */
  emptyTxSums?: boolean;
  /** Simulate the budget lock finding no row (no access). */
  noBudgetLock?: boolean;
  /** Canned change rows for the explicit-resolve change branch. */
  changes?: unknown[];
  /** Chain row for update-mode selections; null = chain not found. */
  chainRow?: Record<string, unknown> | null;
}

/** Stub the whole deps holder; returns the recording mocks. */
const originalDeps = { ...receiptSyncApplyDeps };
const originalLegacyDeps = { ...receiptBudgetApplyDeps };
function stubDeps(overrides: StubOverrides = {}) {
  const { tag } = fakeSqlTag([
    overrides.noBudgetLock
      ? { when: (t) => t.includes('FOR UPDATE OF b'), rows: () => [] }
      : budgetLock,
    emptySorts,
    noResolvedPositions,
    // Update-mode chain verification (S7): 'FOR UPDATE OF i'.
    {
      when: (t) => t.includes('FOR UPDATE OF i'),
      rows: () =>
        overrides.chainRow === null
          ? []
          : [cannedChainRow(overrides.chainRow ?? {})],
    },
  ]);

  const getCachedBuild = mock(async () =>
    overrides.cached === null
      ? null
      : {
          residueHash: 'h1',
          model: 'fake-pro',
          result: overrides.cached ?? cannedBuild(),
        },
  );
  const upsertAiRule = mock(async (_u: string, _b: string, input: unknown) =>
    overrides.upsertAiRuleReturns === null ? null : ({ input } as never),
  );
  const upsertMapping = mock(
    async (_u: string, _b: string, input: unknown) => ({
      input,
    }),
  );
  const accountCreate = mock(async () => ({ id: 'acc-new' }) as never);
  const categoryCreate = mock(
    async (_uid: string, data: Record<string, unknown>) =>
      ({ id: `cat-${String(data.nm)}` }) as never,
  );
  let flowN = 0;
  const flowCreate = mock(
    async (_uid: string, _budgetId: string, _data: unknown) =>
      ({ id: `flow-new-${++flowN}` }) as never,
  );
  const flowUpdate = mock(
    async (_uid: string, _flowId: string, _updates: unknown) => undefined,
  );
  const flowDelete = mock(
    async (_uid: string, _budgetId: string, _flowId: string) => undefined,
  );
  const bulkAttachReceipts = mock(
    async (_u: string, _b: string, targets: Array<{ receiptId: string }>) => ({
      attached: targets.map((t) => ({ id: t.receiptId })),
      skipped: [],
    }),
  );
  const bulkResolve = mock(async (...args: unknown[]) => {
    void args;
    return {
      success: true,
      resolvedCount: 0,
      transactionsAddedCount: (args[2] as unknown[] | undefined)?.length ?? 0,
      failedCount: 0,
      failures: [],
    };
  });
  const upsertCompositions = mock(async () => undefined);
  const createHistoryEntry = mock(
    async (_uid: string, _budgetId: string, _data: unknown) => 'hist-1',
  );
  const findChanges = mock(async () => (overrides.changes ?? []) as never[]);
  const findFlowDetails = mock(async (_u: string, flowIds: string[]) =>
    flowIds.map((id) => ({
      id,
      name: 'Fresh Mart',
      description: null,
      account_id: 'acc-new',
      category_id: 'cat-Groceries',
      transfer_to_account_id: null,
      spans_period: true,
      account_name: 'Checking',
      category_name: 'Groceries',
      category_type: 'E',
      icon_name: null,
    })),
  );
  const scheduleAmounts = mock(
    async (_u: string, flowIds: string[]) =>
      new Map(flowIds.map((id) => [id, 3500])),
  );
  const txSums = mock(
    async (_u: string, _b: string, flowIds: string[], positions: number[]) =>
      overrides.emptyTxSums
        ? new Map<string, number>()
        : new Map(
            flowIds.map((id, i) => [`${id}|${positions[i]}`, 1234] as const),
          ),
  );

  receiptSyncApplyDeps.getSql = (() =>
    tag) as typeof receiptSyncApplyDeps.getSql;
  receiptSyncApplyDeps.withTransaction = (async (
    cb: (
      tx: postgres.TransactionSql,
      options: Record<string, unknown>,
    ) => Promise<unknown>,
    options?: Record<string, unknown>,
  ) =>
    cb(tag, {
      ...options,
      transactionClient: tag,
      eventQueue: [],
    })) as typeof receiptSyncApplyDeps.withTransaction;
  receiptSyncApplyDeps.createReceiptSyncRuleRepository = (() => ({
    getCachedBuild,
    getRules: async () => [],
    upsertAiRule,
  })) as unknown as typeof receiptSyncApplyDeps.createReceiptSyncRuleRepository;
  receiptSyncApplyDeps.createProductMappingRepository = (() => ({
    getMappings: async () =>
      (overrides.mappings ?? []).map((m) => ({
        prod: m.prod,
        flowId: m.flowId,
      })),
    upsertMapping,
  })) as unknown as typeof receiptSyncApplyDeps.createProductMappingRepository;
  // resolvePayingAccount (shared helper) creates the account through the
  // helpers module's deps holder.
  receiptBudgetApplyDeps.createAccountRepository = (() => ({
    create: accountCreate,
  })) as unknown as typeof receiptBudgetApplyDeps.createAccountRepository;
  receiptSyncApplyDeps.createCategoryRepository = (() => ({
    create: categoryCreate,
  })) as unknown as typeof receiptSyncApplyDeps.createCategoryRepository;
  receiptSyncApplyDeps.createFlowRepository = (() => ({
    create: flowCreate,
    update: flowUpdate,
    delete: flowDelete,
    findByIdsWithFullDetailsRaw: findFlowDetails,
    findScheduleAmountsByFlowIds: scheduleAmounts,
  })) as unknown as typeof receiptSyncApplyDeps.createFlowRepository;
  receiptSyncApplyDeps.createReceiptRepository = (() => ({
    bulkAttachReceipts,
  })) as unknown as typeof receiptSyncApplyDeps.createReceiptRepository;
  receiptSyncApplyDeps.createReceiptTransactionLinesRepository = (() => ({
    upsertCompositions,
  })) as unknown as typeof receiptSyncApplyDeps.createReceiptTransactionLinesRepository;
  receiptSyncApplyDeps.createFlowEventChangeRepository = (() => ({
    findChangesWithFullDetailsRaw: findChanges,
  })) as unknown as typeof receiptSyncApplyDeps.createFlowEventChangeRepository;
  receiptSyncApplyDeps.createTransactionRepository = (() => ({
    getSumsByFlowPositions: txSums,
  })) as unknown as typeof receiptSyncApplyDeps.createTransactionRepository;
  receiptSyncApplyDeps.createHistoryRepository = (() => ({
    createHistoryEntry,
  })) as unknown as typeof receiptSyncApplyDeps.createHistoryRepository;
  receiptSyncApplyDeps.fetchBudgetStructure = (async () => ({
    categories: overrides.structureCategories ?? [
      { id: 'cat-house', nm: 'Household', typ: 'E' as const, parentId: null },
    ],
    flows: overrides.structureFlows ?? [
      { id: EXISTING_FLOW, nm: 'Household', catId: 'cat-house', schedules: [] },
    ],
  })) as typeof receiptSyncApplyDeps.fetchBudgetStructure;
  receiptSyncApplyDeps.fetchReportFacts = (async () =>
    overrides.facts ??
    cannedFacts()) as typeof receiptSyncApplyDeps.fetchReportFacts;
  receiptSyncApplyDeps.loadBudgetFlowEvents = (async () => ({
    flows: [],
    events: cannedEvents('flow-new-1'),
  })) as unknown as typeof receiptSyncApplyDeps.loadBudgetFlowEvents;
  receiptSyncApplyDeps.bulkResolveTransactions =
    bulkResolve as unknown as typeof receiptSyncApplyDeps.bulkResolveTransactions;
  receiptSyncApplyDeps.today = () => TODAY;

  return {
    getCachedBuild,
    upsertAiRule,
    upsertMapping,
    accountCreate,
    categoryCreate,
    flowCreate,
    flowUpdate,
    flowDelete,
    bulkAttachReceipts,
    bulkResolve,
    upsertCompositions,
    createHistoryEntry,
  };
}

afterEach(() => {
  Object.assign(receiptSyncApplyDeps, originalDeps);
  Object.assign(receiptBudgetApplyDeps, originalLegacyDeps);
  _resetSyncAppliesForTesting();
});

const fullRequest = () => ({
  residueHash: 'h1',
  account: { kind: 'new' as const, nm: 'Checking', balCents: 150000 },
  flows: [{ ref: 1, amountCents: 3500 }],
  rules: [
    { kind: 'merchant' as const, key: 'FRESHMART' },
    { kind: 'merchant' as const, key: 'ONEOFF' },
    { kind: 'product' as const, key: 'sofa' },
    { kind: 'product' as const, key: 'milk' },
  ],
  revisions: [],
  removals: [],
});

// --- guards -----------------------------------------------------------------

describe('guards', () => {
  test('no cached build for the echoed hash -> 409, nothing written', async () => {
    const stubs = stubDeps({ cached: null });
    const error = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      fullRequest(),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(409);
    expect(stubs.flowCreate).not.toHaveBeenCalled();
    expect(stubs.upsertAiRule).not.toHaveBeenCalled();
  });

  test('a confirmed flow ref outside the proposal -> 400', async () => {
    stubDeps();
    const request = { ...fullRequest(), flows: [{ ref: 9, amountCents: 100 }] };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('not part of this proposal');
  });

  test('a confirmed rule outside the proposal -> 400', async () => {
    stubDeps();
    const request = {
      ...fullRequest(),
      rules: [{ kind: 'merchant' as const, key: 'NOT-A-RULE' }],
    };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('not part of this proposal');
  });

  test('a rule routing to an UNCONFIRMED flow -> 400', async () => {
    stubDeps();
    const request = {
      ...fullRequest(),
      flows: [],
      rules: [{ kind: 'merchant' as const, key: 'FRESHMART' }],
    };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('was not confirmed');
  });

  test('a confirmed flow with no confirmed rule feeding it -> 400', async () => {
    stubDeps();
    const request = {
      ...fullRequest(),
      rules: [{ kind: 'merchant' as const, key: 'ONEOFF' }],
    };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('no confirmed rule');
  });

  test('confirmed flows without an account -> 400', async () => {
    stubDeps();
    const request = { ...fullRequest(), account: undefined };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('paying account');
  });

  test('a flow confirmed twice -> 400', async () => {
    stubDeps();
    const request = {
      ...fullRequest(),
      flows: [
        { ref: 1, amountCents: 3500 },
        { ref: 1, amountCents: 9999 },
      ],
    };
    await expect(
      applyReceiptSyncProposal(USER, BUDGET, request),
    ).rejects.toThrow('confirmed twice');
  });

  test('no budget lock row (no edit access) -> 404, nothing written', async () => {
    const stubs = stubDeps({ noBudgetLock: true });
    const error = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      fullRequest(),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(404);
    expect(stubs.flowCreate).not.toHaveBeenCalled();
    expect(stubs.bulkResolve).not.toHaveBeenCalled();
  });
});

// --- skip reasons (honest degradation, never silent drops) -------------------

describe('skip reasons', () => {
  test('a same-name NON-expense category makes the flow skip, and its rule skip too', async () => {
    const stubs = stubDeps({
      structureCategories: [
        { id: 'cat-sal', nm: 'Groceries', typ: 'I', parentId: null },
      ],
    });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.createdFlows).toBe(0);
    expect(stubs.flowCreate).not.toHaveBeenCalled();
    expect(result.skipped).toContainEqual({
      name: 'Fresh Mart',
      reason: 'An existing category with this name is not an expense.',
    });
    expect(result.skipped).toContainEqual({
      name: 'FRESHMART',
      reason: 'Its flow was not created.',
    });
    // The merchant rule was NOT written: the merchant re-enters the residue.
    const merchantRules = stubs.upsertAiRule.mock.calls
      .map((call) => call[2] as { kind: string; key: string })
      .filter((input) => input.key === 'FRESHMART');
    expect(merchantRules).toEqual([]);
    // No backfill for a flow that does not exist.
    expect(stubs.bulkResolve).not.toHaveBeenCalled();
  });

  test('an existing-category placement whose category vanished skips the flow', async () => {
    const build = cannedBuild();
    build.newCategories = [];
    build.flows[0] = {
      ...build.flows[0],
      categoryId: 'cat-gone',
      newCategoryIndex: null,
    };
    const stubs = stubDeps({ cached: build });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(stubs.flowCreate).not.toHaveBeenCalled();
    expect(result.skipped).toContainEqual({
      name: 'Fresh Mart',
      reason: 'Its category no longer exists. Sync again.',
    });
  });

  test('a new category under a vanished parent skips its flows with the reason', async () => {
    const build = cannedBuild();
    build.newCategories[0] = {
      ...build.newCategories[0],
      parentCategoryId: 'cat-gone',
    };
    const stubs = stubDeps({ cached: build });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(stubs.categoryCreate).not.toHaveBeenCalled();
    expect(result.skipped).toContainEqual({
      name: 'Fresh Mart',
      reason: 'The parent category no longer exists.',
    });
  });

  test('a same-name EXPENSE category is reused, never duplicated', async () => {
    const stubs = stubDeps({
      structureCategories: [
        { id: 'cat-groc', nm: 'Groceries', typ: 'E', parentId: null },
      ],
    });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.reusedCategories).toBe(1);
    expect(result.createdCategories).toBe(0);
    expect(stubs.categoryCreate).not.toHaveBeenCalled();
    const flowInput = stubs.flowCreate.mock.calls[0][2] as { cat: string };
    expect(flowInput.cat).toBe('cat-groc');
  });

  test('a new category under an EXISTING top-level parent chains to it', async () => {
    const build = cannedBuild();
    build.newCategories[0] = {
      ...build.newCategories[0],
      parentCategoryId: 'cat-house',
    };
    const stubs = stubDeps({ cached: build });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.createdCategories).toBe(1);
    const categoryInput = stubs.categoryCreate.mock.calls[0][1] as {
      par?: string;
    };
    expect(categoryInput.par).toBe('cat-house');
  });

  test('a flow placed in an EXISTING category creates no category at all', async () => {
    const build = cannedBuild();
    build.newCategories = [];
    build.flows[0] = {
      ...build.flows[0],
      categoryId: 'cat-house',
      newCategoryIndex: null,
    };
    const stubs = stubDeps({ cached: build });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.createdCategories).toBe(0);
    expect(result.createdFlows).toBe(1);
    expect(stubs.categoryCreate).not.toHaveBeenCalled();
    const flowInput = stubs.flowCreate.mock.calls[0][2] as { cat: string };
    expect(flowInput.cat).toBe('cat-house');
  });

  test('an unusable NEW parent poisons its child with the honest reason', async () => {
    const build = cannedBuild();
    build.newCategories = [
      {
        index: 1,
        name: 'Salary',
        parentCategoryId: null,
        parentNewIndex: null,
      },
      {
        index: 2,
        name: 'Groceries',
        parentCategoryId: null,
        parentNewIndex: 1,
      },
    ];
    build.flows[0] = { ...build.flows[0], newCategoryIndex: 2 };
    const stubs = stubDeps({
      cached: build,
      structureCategories: [
        // The proposed new parent's name collides with an INCOME category.
        { id: 'cat-sal', nm: 'Salary', typ: 'I', parentId: null },
      ],
    });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(stubs.categoryCreate).not.toHaveBeenCalled();
    expect(result.skipped).toContainEqual({
      name: 'Fresh Mart',
      reason: 'The parent category could not be created.',
    });
  });

  test('a chained new parent is created before its child', async () => {
    const build = cannedBuild();
    build.newCategories = [
      {
        index: 1,
        name: 'Errands',
        parentCategoryId: null,
        parentNewIndex: null,
      },
      {
        index: 2,
        name: 'Groceries',
        parentCategoryId: null,
        parentNewIndex: 1,
      },
    ];
    build.flows[0] = { ...build.flows[0], newCategoryIndex: 2 };
    const stubs = stubDeps({ cached: build });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.createdCategories).toBe(2);
    const names = stubs.categoryCreate.mock.calls.map(
      (call) => (call[1] as { nm: string }).nm,
    );
    expect(names).toEqual(['Errands', 'Groceries']);
    const child = stubs.categoryCreate.mock.calls[1][1] as { par?: string };
    expect(child.par).toBe('cat-Errands');
  });
});

// --- structure + rules -------------------------------------------------------

describe('structure + rules', () => {
  test('creates the category and the flow at the proposed cadence, tracking ON, backdated', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest(), {
      firebaseUid: 'fb-user',
    });

    expect(result.accountCreated).toBe(true);
    expect(result.createdCategories).toBe(1);
    expect(result.createdFlows).toBe(1);
    expect(result.adoptedFlows).toBe(0);
    expect(result.skipped).toEqual([]);

    expect(stubs.categoryCreate).toHaveBeenCalledTimes(1);
    const categoryInput = stubs.categoryCreate.mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(categoryInput.nm).toBe('Groceries');
    expect(categoryInput.typ).toBe('E');
    expect(categoryInput.par).toBeUndefined();

    expect(stubs.flowCreate).toHaveBeenCalledTimes(1);
    const flowInput = stubs.flowCreate.mock.calls[0][2] as {
      nm: string;
      act: string;
      cat: string;
      prg: boolean;
      rng: boolean;
      sch: Array<Record<string, unknown>>;
    };
    expect(flowInput.nm).toBe('Fresh Mart');
    expect(flowInput.act).toBe('acc-new');
    expect(flowInput.cat).toBe('cat-Groceries');
    // Tracking ON (E7).
    expect(flowInput.prg).toBe(true);
    expect(flowInput.rng).toBe(true);
    // Monthly cadence, backdated 3 periods (evidence May..Aug, today Aug 8).
    expect(flowInput.sch).toHaveLength(1);
    expect(flowInput.sch[0].amt).toBe(3500);
    expect(flowInput.sch[0].weekly).toBe(false);
    expect(flowInput.sch[0].evy).toBe(1);
    expect(flowInput.sch[0].dts).toEqual([1]);
    expect((flowInput.sch[0].beg as Date).toISOString()).toBe(
      '2026-05-01T12:00:00.000Z',
    );
  });

  test('writes every confirmed verdict durably (E8), targets server-resolved', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());

    const aiRuleInputs = stubs.upsertAiRule.mock.calls.map(
      (call) => call[2] as Record<string, unknown>,
    );
    expect(aiRuleInputs).toContainEqual({
      kind: 'M',
      key: 'FRESHMART',
      flowId: 'flow-new-1',
    });
    expect(aiRuleInputs).toContainEqual({
      kind: 'M',
      key: 'ONEOFF',
      flowId: null,
    });
    expect(
      aiRuleInputs.find((input) => input.kind === 'P' && input.key === 'sofa'),
    ).toMatchObject({ flowId: null });

    expect(stubs.upsertMapping).toHaveBeenCalledTimes(1);
    expect(stubs.upsertMapping.mock.calls[0][2]).toMatchObject({
      prod: 'milk',
      flowId: EXISTING_FLOW,
      src: 'A',
    });
    expect(result.rulesWritten).toBe(4);
  });

  test('adopts an existing same-name flow instead of duplicating (idempotent re-apply)', async () => {
    const stubs = stubDeps({
      structureFlows: [
        {
          id: 'f-adopted',
          nm: 'Fresh Mart',
          catId: 'cat-house',
          schedules: [],
        },
      ],
    });
    receiptSyncApplyDeps.loadBudgetFlowEvents = (async () => ({
      flows: [],
      events: cannedEvents('f-adopted'),
    })) as unknown as typeof receiptSyncApplyDeps.loadBudgetFlowEvents;

    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(result.createdFlows).toBe(0);
    expect(result.adoptedFlows).toBe(1);
    expect(stubs.flowCreate).not.toHaveBeenCalled();
    // The category was not needed either (the flow already exists).
    expect(stubs.categoryCreate).not.toHaveBeenCalled();
    // The backfill still ran against the adopted flow (crash-completion).
    expect(stubs.bulkResolve).toHaveBeenCalledTimes(1);
    const matches = stubs.bulkResolve.mock.calls[0][2] as Array<{
      itemId: string;
    }>;
    expect(new Set(matches.map((m) => m.itemId))).toEqual(
      new Set(['f-adopted']),
    );
    // The merchant rule resolved to the ADOPTED flow id.
    const aiRuleInputs = stubs.upsertAiRule.mock.calls.map(
      (call) => call[2] as Record<string, unknown>,
    );
    expect(aiRuleInputs).toContainEqual({
      kind: 'M',
      key: 'FRESHMART',
      flowId: 'f-adopted',
    });
  });

  test('a product the user mapped since the build is skipped, never overwritten', async () => {
    const stubs = stubDeps({
      mappings: [{ prod: 'milk', flowId: 'f-user-choice' }],
    });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(stubs.upsertMapping).not.toHaveBeenCalled();
    expect(result.skipped).toContainEqual({
      name: 'milk',
      reason: 'Already mapped.',
    });
    expect(result.rulesWritten).toBe(3);
  });

  test('an upsertAiRule refused by a user rule does not count as written', async () => {
    stubDeps({ upsertAiRuleReturns: null });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    // 3 sync-rule upserts refused; only the product mapping wrote.
    expect(result.rulesWritten).toBe(1);
  });
});

// --- backfill (E7) ----------------------------------------------------------

describe('history backfill', () => {
  test('attach -> post (balance-inert) -> resolve past periods; current stays open', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest(), {
      correlationId: 'corr-1',
      firebaseUid: 'fb-user',
    });

    // ATTACH: every receipt linked to its period's event, before resolution.
    expect(stubs.bulkAttachReceipts).toHaveBeenCalledTimes(1);
    const attachTargets = stubs.bulkAttachReceipts.mock.calls[0][2] as Array<{
      receiptId: string;
      pos: number;
    }>;
    expect(attachTargets).toHaveLength(4);
    expect(new Map(attachTargets.map((t) => [t.receiptId, t.pos]))).toEqual(
      new Map([
        ['r-may', 1],
        ['r-jun', 2],
        ['r-jul', 3],
        ['r-aug', 4],
      ]),
    );

    // POST: one engine call, one transaction per receipt, balance-inert.
    expect(stubs.bulkResolve).toHaveBeenCalledTimes(1);
    const [uid, budget, matches, correlationId, firebaseUid, options] = stubs
      .bulkResolve.mock.calls[0] as unknown as [
      string,
      string,
      Array<{
        itemId: string;
        eventPos: number;
        transaction: {
          amount: number;
          date: string;
          source: string;
          receiptId: string;
          description: string;
          hash: string;
        };
      }>,
      string,
      string,
      Record<string, unknown>,
    ];
    expect(uid).toBe(USER);
    expect(budget).toBe(BUDGET);
    expect(correlationId).toBe('corr-1');
    expect(firebaseUid).toBe('fb-user');
    expect(options).toEqual({
      skipBalanceImpact: true,
      skipResolve: true,
      balanceSource: 'receipt',
    });
    expect(matches).toHaveLength(4);
    const byReceipt = new Map(matches.map((m) => [m.transaction.receiptId, m]));
    expect(byReceipt.get('r-may')?.eventPos).toBe(1);
    expect(byReceipt.get('r-may')?.transaction.amount).toBe(3000);
    expect(byReceipt.get('r-may')?.transaction.date).toBe('2026-05-05');
    expect(byReceipt.get('r-may')?.transaction.source).toBe('manual');
    expect(byReceipt.get('r-may')?.transaction.description).toBe('Fresh Mart');
    expect(byReceipt.get('r-aug')?.eventPos).toBe(4);
    // The deterministic association hash (16 hex chars) rides every row.
    for (const match of matches) {
      expect(match.transaction.hash).toMatch(/^[0-9a-f]{16}$/);
    }

    // PROVENANCE: one snapshot per (receipt, flow).
    expect(stubs.upsertCompositions).toHaveBeenCalledTimes(4);

    // RESOLVE: the three fully past periods resolve with their ACTUAL spend;
    // the August (current) period stays open.
    expect(stubs.createHistoryEntry).toHaveBeenCalledTimes(3);
    const resolvedPositions = stubs.createHistoryEntry.mock.calls.map(
      (call) => (call[2] as { pos: number }).pos,
    );
    expect(resolvedPositions.sort()).toEqual([1, 2, 3]);
    for (const call of stubs.createHistoryEntry.mock.calls) {
      const data = call[2] as {
        actualAmount: number;
        amt: number;
        dueOn: Date;
      };
      expect(data.actualAmount).toBe(1234); // the posted transactions' sum
      expect(data.amt).toBe(3500); // budgeted = the schedule amount
    }

    expect(result.backfill).toEqual({
      postedTransactions: 4,
      resolvedPeriods: 3,
      attachedReceipts: 4,
      droppedReceipts: 0,
    });
  });

  test('evidence older than the backdated start is dropped: no post, no attach (E5)', async () => {
    const facts = cannedFacts();
    facts.receipts.push({
      id: 'r-ancient',
      date: '2026-01-15',
      merchant: 'FRESHMART',
      merchantDisplay: 'Fresh Mart',
      totalCents: 9999,
      cur: 'USD',
    });
    const stubs = stubDeps({ facts });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());

    const matches = stubs.bulkResolve.mock.calls[0][2] as Array<{
      transaction: { receiptId: string };
    }>;
    expect(matches.some((m) => m.transaction.receiptId === 'r-ancient')).toBe(
      false,
    );
    const attachTargets = stubs.bulkAttachReceipts.mock.calls[0][2] as Array<{
      receiptId: string;
    }>;
    expect(attachTargets.some((t) => t.receiptId === 'r-ancient')).toBe(false);
    expect(result.backfill.droppedReceipts).toBe(1);
  });

  test('an engine auto-resolve is not resolved twice', async () => {
    const stubs = stubDeps();
    // After posting, the May event reads as already resolved.
    const { tag } = fakeSqlTag([
      budgetLock,
      emptySorts,
      {
        when: (t) => t.includes('schedule_resolved_positions'),
        rows: () => [{ schedule_id: 'sch-new', position: 1 }],
      },
    ]);
    receiptSyncApplyDeps.getSql = (() =>
      tag) as typeof receiptSyncApplyDeps.getSql;
    receiptSyncApplyDeps.withTransaction = (async (
      cb: (
        tx: postgres.TransactionSql,
        options: Record<string, unknown>,
      ) => Promise<unknown>,
      options?: Record<string, unknown>,
    ) =>
      cb(tag, {
        ...options,
        transactionClient: tag,
        eventQueue: [],
      })) as typeof receiptSyncApplyDeps.withTransaction;

    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    // Only June and July resolve explicitly; May counts as auto-resolved.
    expect(stubs.createHistoryEntry).toHaveBeenCalledTimes(2);
    expect(result.backfill.resolvedPeriods).toBe(3);
  });

  test('a second concurrent apply on the same budget is refused (single-flight)', async () => {
    const stubs = stubDeps();
    // Hold the first apply open inside the transaction boundary.
    let releaseFirst: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const innerWithTransaction = receiptSyncApplyDeps.withTransaction;
    receiptSyncApplyDeps.withTransaction = (async (
      cb: never,
      options?: never,
    ) => {
      await gate;
      return (
        innerWithTransaction as unknown as (a: never, b?: never) => unknown
      )(cb, options);
    }) as typeof receiptSyncApplyDeps.withTransaction;

    const first = applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    const second = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      fullRequest(),
    ).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (second as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(409);

    releaseFirst();
    const result = await first;
    expect(result.createdFlows).toBe(1);
    expect(stubs.flowCreate).toHaveBeenCalledTimes(1);

    // The guard released: a follow-up apply is accepted again.
    const third = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    expect(third.adoptedFlows).toBeGreaterThanOrEqual(0);
  });

  test('a change record with an amount override drives the resolved budgeted amount', async () => {
    const stubs = stubDeps({
      changes: [
        {
          id: 'chg-1',
          schedule_id: 'sch-new',
          position: 1,
          name: 'Adjusted Fresh Mart',
          description: null,
          amount: 5555,
          flow_name: 'Fresh Mart',
          flow_description: null,
          account_id: 'acc-new',
          category_id: 'cat-Groceries',
          transfer_to_account_id: null,
        },
      ],
    });
    await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    const posOne = stubs.createHistoryEntry.mock.calls
      .map(
        (call) =>
          call[2] as {
            pos: number;
            amt: number;
            actualAmount: number;
            change?: { id?: string };
          },
      )
      .find((data) => data.pos === 1);
    expect(posOne).toBeDefined();
    expect(posOne!.amt).toBe(5555); // the change's amount override, not 3500
    expect(posOne!.actualAmount).toBe(1234);
    expect(posOne!.change?.id).toBe('chg-1');
  });

  test('an event whose posting never landed is not resolved (no phantom history)', async () => {
    const stubs = stubDeps({ emptyTxSums: true });
    const result = await applyReceiptSyncProposal(USER, BUDGET, fullRequest());
    // The explicit resolves all bail on totalSpent 0: no history rows.
    expect(stubs.createHistoryEntry).not.toHaveBeenCalled();
    expect(result.backfill.resolvedPeriods).toBe(0);
  });

  test('a rules-only apply runs no backfill', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(USER, BUDGET, {
      residueHash: 'h1',
      flows: [],
      rules: [
        { kind: 'merchant', key: 'ONEOFF' },
        { kind: 'product', key: 'milk' },
      ],
      revisions: [],
      removals: [],
    });
    expect(stubs.bulkResolve).not.toHaveBeenCalled();
    expect(stubs.bulkAttachReceipts).not.toHaveBeenCalled();
    expect(result.backfill).toEqual({
      postedTransactions: 0,
      resolvedPeriods: 0,
      attachedReceipts: 0,
      droppedReceipts: 0,
    });
  });
});

// --- update-mode selections (S6 -> S7) ---------------------------------------

const updateOnlyRequest = (
  overrides: Partial<{
    revisions: Array<{
      flowId: string;
      scheduleId: string;
      amountCents: number;
    }>;
    removals: Array<{ flowId: string; scheduleId: string }>;
  }> = {},
) => ({
  residueHash: 'h1',
  flows: [],
  rules: [],
  revisions: overrides.revisions ?? [],
  removals: overrides.removals ?? [],
});

describe('update-mode selections (revisions + removals)', () => {
  const REVISION = { flowId: 'f-rev', scheduleId: 's-rev', amountCents: 6000 };
  const REMOVAL = { flowId: 'f-rev', scheduleId: 's-rev' };

  test('an update-only apply needs NO cached build and runs no backfill', async () => {
    const stubs = stubDeps({ cached: null }); // no cache row exists
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    );
    expect(stubs.getCachedBuild).not.toHaveBeenCalled();
    expect(stubs.bulkResolve).not.toHaveBeenCalled();
    expect(result.revisedFlows).toBe(1);
    expect(result.backfill.resolvedPeriods).toBe(0);
  });

  test('a revision replaces the schedule IN PLACE with only the amount changed', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    );
    expect(result.revisedFlows).toBe(1);
    expect(stubs.flowUpdate).toHaveBeenCalledTimes(1);
    const [, flowId, updates] = stubs.flowUpdate.mock.calls[0] as [
      string,
      string,
      { sort: number; sch: Array<Record<string, unknown>> },
    ];
    expect(flowId).toBe('f-rev');
    // sort rides along so the flows row updates and the version bumps.
    expect(updates.sort).toBe(7);
    expect(updates.sch).toHaveLength(1);
    expect(updates.sch[0]).toMatchObject({
      id: 's-rev',
      amt: 6000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1],
    });
  });

  test('a weekly chain keeps its weekday shape through the revision', async () => {
    const stubs = stubDeps({
      chainRow: {
        is_weekly: true,
        interval_every: 1,
        monthly_dates: [],
        weekly_days: [4],
      },
    });
    await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    );
    const [, , updates] = stubs.flowUpdate.mock.calls[0] as [
      string,
      string,
      { sch: Array<Record<string, unknown>> },
    ];
    expect(updates.sch[0]).toMatchObject({
      amt: 6000,
      weekly: true,
      dys: [4],
    });
    expect(updates.sch[0].dts).toBeUndefined();
  });

  test('a quarterly chain (every-3) passes the cadence verification', async () => {
    const stubs = stubDeps({ chainRow: { interval_every: 3 } });
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    );
    expect(result.revisedFlows).toBe(1);
    expect(stubs.flowUpdate).toHaveBeenCalledTimes(1);
  });

  test('an already-matching amount is an idempotent skip (no write, no version churn)', async () => {
    const stubs = stubDeps({ chainRow: { amount: 6000 } });
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    );
    expect(result.revisedFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Utilities', reason: 'Already up to date.' },
    ]);
    expect(stubs.flowUpdate).not.toHaveBeenCalled();
  });

  test('a reshaped chain (second schedule) -> 409, nothing written', async () => {
    const stubs = stubDeps({ chainRow: { schedule_count: 2 } });
    const error = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ revisions: [REVISION] }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(409);
    expect(stubs.flowUpdate).not.toHaveBeenCalled();
  });

  test('an unclean cadence (every-2 months) -> 409', async () => {
    const stubs = stubDeps({ chainRow: { interval_every: 2 } });
    await expect(
      applyReceiptSyncProposal(
        USER,
        BUDGET,
        updateOnlyRequest({ revisions: [REVISION] }),
      ),
    ).rejects.toThrow('changed since it was computed');
    expect(stubs.flowUpdate).not.toHaveBeenCalled();
  });

  test('a vanished chain on a REVISION -> 409 (a real conflict)', async () => {
    stubDeps({ chainRow: null });
    await expect(
      applyReceiptSyncProposal(
        USER,
        BUDGET,
        updateOnlyRequest({ revisions: [REVISION] }),
      ),
    ).rejects.toThrow('no longer exists');
  });

  test('a removal deletes the flow through the canonical repository delete', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ removals: [REMOVAL] }),
    );
    expect(result.removedFlows).toBe(1);
    expect(stubs.flowDelete).toHaveBeenCalledWith(USER, BUDGET, 'f-rev');
  });

  test('a vanished chain on a REMOVAL is an idempotent skip, not a failure', async () => {
    const stubs = stubDeps({ chainRow: null });
    const result = await applyReceiptSyncProposal(
      USER,
      BUDGET,
      updateOnlyRequest({ removals: [REMOVAL] }),
    );
    expect(result.removedFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'A removed flow', reason: 'Already removed.' },
    ]);
    expect(stubs.flowDelete).not.toHaveBeenCalled();
  });

  test('revisions ride along with a build apply in the same transaction', async () => {
    const stubs = stubDeps();
    const result = await applyReceiptSyncProposal(USER, BUDGET, {
      ...fullRequest(),
      revisions: [REVISION],
    });
    expect(result.createdFlows).toBe(1);
    expect(result.revisedFlows).toBe(1);
    expect(stubs.flowUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('default deps are the real implementations (D-034 seam contract)', () => {
  // The deps holder's defaults must call through to the LIVE bindings (the
  // whole point of the call-time wrappers): a wrong default would make every
  // swapped-in-test behavior a lie in production. Fetch wrappers run against
  // a stub sql tag; the loader and engine wrappers run against their own
  // module seams / instance methods so no DB is touched.
  test('the fetch wrappers call through to the real fetchers', async () => {
    const stubSql = ((..._args: unknown[]) =>
      Promise.resolve([])) as unknown as Parameters<
      typeof originalDeps.fetchReportFacts
    >[2];
    expect(await originalDeps.fetchReportFacts(USER, BUDGET, stubSql)).toEqual({
      receipts: [],
      lines: [],
    });
    expect(
      await originalDeps.fetchBudgetStructure(USER, BUDGET, stubSql),
    ).toEqual({ categories: [], flows: [] });
  });

  test('the loader wrapper delegates to the real loadBudgetFlowEvents', async () => {
    const { budgetDataLoaderDeps } = await import('../budget-data.loader');
    const originalLoaderDeps = { ...budgetDataLoaderDeps };
    const emptyRepo = (() => ({
      findByBudgetId: async () => [],
    })) as never;
    budgetDataLoaderDeps.createFlowRepository = emptyRepo;
    budgetDataLoaderDeps.createFlowEventChangeRepository = emptyRepo;
    budgetDataLoaderDeps.createAccountRepository = emptyRepo;
    budgetDataLoaderDeps.createCategoryRepository = emptyRepo;
    try {
      const loaded = await originalDeps.loadBudgetFlowEvents(USER, BUDGET, {
        forecastMonths: 1,
      });
      expect(loaded).toEqual({ flows: [], events: [] });
    } finally {
      Object.assign(budgetDataLoaderDeps, originalLoaderDeps);
    }
  });

  test('the engine wrapper delegates to the live atomicOperations method', async () => {
    const { atomicOperations } = await import('../AtomicOperations');
    const original = atomicOperations.bulkResolveTransactions;
    const seen: unknown[][] = [];
    atomicOperations.bulkResolveTransactions = (async (...args: unknown[]) => {
      seen.push(args);
      return {
        success: true,
        resolvedCount: 0,
        transactionsAddedCount: 0,
        failedCount: 0,
        failures: [],
      };
    }) as typeof atomicOperations.bulkResolveTransactions;
    try {
      const result = await originalDeps.bulkResolveTransactions(
        USER,
        BUDGET,
        [],
        'corr',
        'fb',
        { skipBalanceImpact: true, balanceSource: 'receipt' },
      );
      expect(result.success).toBe(true);
      expect(seen).toHaveLength(1);
      expect(seen[0][5]).toEqual({
        skipBalanceImpact: true,
        balanceSource: 'receipt',
      });
    } finally {
      atomicOperations.bulkResolveTransactions = original;
    }
  });

  test('factories construct the real repository classes', async () => {
    const { sql } = await import('../../db/config');
    const { ReceiptSyncRuleRepository } = await import(
      '../../repositories/receipt-sync-rule.repository'
    );
    const { ProductMappingRepository } = await import(
      '../../repositories/product-mapping.repository'
    );
    expect(originalDeps.getSql()).toBe(sql);
    expect(originalDeps.createReceiptSyncRuleRepository()).toBeInstanceOf(
      ReceiptSyncRuleRepository,
    );
    expect(originalDeps.createProductMappingRepository()).toBeInstanceOf(
      ProductMappingRepository,
    );
  });
});
