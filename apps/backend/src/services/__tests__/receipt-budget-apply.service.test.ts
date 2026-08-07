/**
 * Unit tests for the receipt budget proposal APPLY orchestration (slice 5,
 * D10): the real service code runs against a canned tagged-template `tx`
 * and stubbed repository factories via the deps holder (the AtomicOperations
 * D-035 pattern), so every decision the coordinator makes is driven here
 * without module mocks:
 *
 * - account resolution (existing verified in-budget, same-name reuse,
 *   manual creation) and the missing-account guard;
 * - category reuse vs create vs skip (already budgeted, name collisions);
 * - the monthly-due-the-1st schedule shape handed to the flow repository;
 * - revision chain re-verification (missing, no longer plain monthly),
 *   equal-amount skip, and the version-bumping canonical update call.
 *
 * Real DB semantics (atomicity, TOCTOU serialization, RLS, SSE, version
 * bumps) are proven in `integration-tests/receipt-budget-apply.test.ts`.
 */

import { describe, test, expect, afterEach, mock } from 'bun:test';
import type postgres from 'postgres';

// db/config (reached via base.repository) throws at import time without a
// DATABASE_URL; the stubbed transaction below means no connection opens.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
const { applyBudgetProposal, firstMonthlyDueDate, receiptBudgetApplyDeps } =
  await import('../receipt-budget-apply.service');
const { ReceiptProposalApplyError } = await import(
  '../../errors/receipt.errors'
);

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';
const ACCOUNT = '55555555-5555-4555-8555-555555555555';

interface Matcher {
  when: (text: string) => boolean;
  rows: () => unknown[];
}

/** Tagged-template fake: routes each query to canned rows by distinctive
 * SQL text, first match wins; unmatched queries return no rows. */
function fakeTx(matchers: Matcher[]): {
  tx: postgres.TransactionSql;
  queries: string[];
} {
  const queries: string[] = [];
  const tag = (strings: TemplateStringsArray): Promise<unknown[]> => {
    const text = strings.join(' ');
    queries.push(text);
    const matcher = matchers.find((m) => m.when(text));
    return Promise.resolve(matcher ? matcher.rows() : []);
  };
  return { tx: tag as unknown as postgres.TransactionSql, queries };
}

const budgetLock: Matcher = {
  when: (t) => t.includes('FOR UPDATE OF b'),
  rows: () => [{ id: BUDGET }],
};
const emptySorts: Matcher = {
  when: (t) => t.includes('MAX(c.sort_order)'),
  rows: () => [{ cat_max: 99, flow_max: 99, account_max: 99 }],
};

/** A plain monthly revision chain row (amount 5000, sort 130). */
function chainRow(overrides: Record<string, unknown> = {}) {
  return {
    schedule_id: SCHEDULE,
    amount: '5000',
    is_repeating: true,
    is_weekly: false,
    interval_every: null,
    start_date: new Date('2026-06-01T12:00:00Z'),
    has_end: false,
    end_date: null,
    starting_position: 1,
    flow_id: FLOW,
    flow_name: 'Dairy & eggs',
    sort_order: '130',
    schedule_count: '1',
    monthly_dates: [1],
    ...overrides,
  };
}
const chainMatcher = (overrides: Record<string, unknown> = {}): Matcher => ({
  when: (t) => t.includes('FOR UPDATE OF i'),
  rows: () => [chainRow(overrides)],
});

/** Stub the deps holder for one test run; restored in afterEach. */
const originalDeps = { ...receiptBudgetApplyDeps };
function stubDeps(tx: postgres.TransactionSql) {
  const accountCreate = mock(
    async (_uid: string, data: Record<string, unknown>) =>
      ({ id: 'acc-new', nm: data.nm }) as never,
  );
  const categoryCreate = mock(
    async (_uid: string, data: Record<string, unknown>) =>
      ({ id: `cat-${String(data.nm)}`, nm: data.nm }) as never,
  );
  const flowCreate = mock(
    async (_uid: string, _budgetId: string, _data: unknown) =>
      ({ id: 'flow-new' }) as never,
  );
  const flowUpdate = mock(
    async (_uid: string, _flowId: string, _data: unknown) =>
      ({ id: FLOW }) as never,
  );

  receiptBudgetApplyDeps.withTransaction = (async (
    cb: (
      tx: postgres.TransactionSql,
      options: Record<string, unknown>,
    ) => Promise<unknown>,
    options?: Record<string, unknown>,
  ) =>
    cb(tx, {
      ...options,
      transactionClient: tx,
      eventQueue: [],
    })) as typeof receiptBudgetApplyDeps.withTransaction;
  receiptBudgetApplyDeps.createAccountRepository = (() => ({
    create: accountCreate,
  })) as unknown as typeof receiptBudgetApplyDeps.createAccountRepository;
  receiptBudgetApplyDeps.createCategoryRepository = (() => ({
    create: categoryCreate,
  })) as unknown as typeof receiptBudgetApplyDeps.createCategoryRepository;
  receiptBudgetApplyDeps.createFlowRepository = (() => ({
    create: flowCreate,
    update: flowUpdate,
  })) as unknown as typeof receiptBudgetApplyDeps.createFlowRepository;

  return { accountCreate, categoryCreate, flowCreate, flowUpdate };
}

afterEach(() => {
  Object.assign(receiptBudgetApplyDeps, originalDeps);
});

const categorySelection = (dept: string, amountCents: number) =>
  ({ kind: 'category', dept, amountCents }) as const;
const revisionSelection = (amountCents: number) =>
  ({
    kind: 'revision',
    flowId: FLOW,
    scheduleId: SCHEDULE,
    amountCents,
  }) as const;
const newAccount = { kind: 'new', nm: 'Checking', balCents: 150000 } as const;

describe('guards', () => {
  test('category selections without an account throw 400 before any transaction', async () => {
    const { tx, queries } = fakeTx([]);
    stubDeps(tx);
    await expect(
      applyBudgetProposal(USER, BUDGET, {
        selections: [categorySelection('produce', 21800)],
      }),
    ).rejects.toThrow(ReceiptProposalApplyError);
    expect(queries).toHaveLength(0); // never reached the transaction
  });

  test('a budget the user cannot edit throws 404 from the lock', async () => {
    const { tx } = fakeTx([]); // lock query returns no row
    const { flowCreate } = stubDeps(tx);
    const error = await applyBudgetProposal(USER, BUDGET, {
      selections: [categorySelection('produce', 21800)],
      account: newAccount,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(404);
    expect(flowCreate).not.toHaveBeenCalled();
  });
});

describe('build (category selections)', () => {
  test('creates the account, category, and a monthly flow due the 1st', async () => {
    const { tx } = fakeTx([budgetLock, emptySorts]); // empty structure, no accounts
    const { accountCreate, categoryCreate, flowCreate } = stubDeps(tx);

    const result = await applyBudgetProposal(
      USER,
      BUDGET,
      {
        selections: [categorySelection('produce', 21800)],
        account: newAccount,
      },
      { correlationId: 'corr-1', firebaseUid: 'fb-1' },
    );

    expect(accountCreate).toHaveBeenCalledTimes(1);
    expect(accountCreate.mock.calls[0][0]).toBe(USER);
    expect(accountCreate.mock.calls[0][1]).toEqual({
      bgt: BUDGET,
      nm: 'Checking',
      des: '',
      bal: 150000,
      icn: 'wallet-outline',
      sort: 100,
      typ: 'checking',
    });

    expect(categoryCreate).toHaveBeenCalledTimes(1);
    expect(categoryCreate.mock.calls[0][1]).toEqual({
      bgt: BUDGET,
      typ: 'E',
      nm: 'Produce', // derived from the taxonomy, never client-sent
      des: 'Created from your receipts.',
      icn: 'cart-outline',
      sort: 100,
    });

    expect(flowCreate).toHaveBeenCalledTimes(1);
    const [flowUser, flowBudget] = flowCreate.mock.calls[0];
    const flowData = flowCreate.mock.calls[0][2] as {
      nm: string;
      act: string;
      cat: string;
      auto: boolean;
      sort: number;
      sch: Array<Record<string, unknown>>;
    };
    expect([flowUser, flowBudget]).toEqual([USER, BUDGET]);
    expect(flowData.nm).toBe('Produce');
    expect(flowData.act).toBe('acc-new');
    expect(flowData.cat).toBe('cat-Produce');
    expect(flowData.sort).toBe(100);
    expect(flowData.sch).toHaveLength(1);
    const schedule = flowData.sch[0];
    expect(schedule.amt).toBe(21800);
    expect(schedule.rep).toBe(true);
    expect(schedule.weekly).toBe(false);
    expect(schedule.evy).toBe(1);
    expect(schedule.dts).toEqual([1]); // due the 1st (D10)
    expect((schedule.beg as Date).getDate()).toBe(1);

    expect(result).toEqual({
      accountId: 'acc-new',
      accountCreated: true,
      createdCategories: 1,
      reusedCategories: 0,
      createdFlows: 1,
      revisedFlows: 0,
      skipped: [],
    });
  });

  test('reuses a matching empty expense category instead of duplicating', async () => {
    const { tx } = fakeTx([
      budgetLock,
      emptySorts,
      {
        when: (t) => t.includes('FROM categories c'),
        rows: () => [{ id: 'cat-1', name: 'Produce', type: 'E' }],
      },
    ]);
    const { categoryCreate, flowCreate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [categorySelection('produce', 21800)],
      account: newAccount,
    });

    expect(categoryCreate).not.toHaveBeenCalled();
    expect(flowCreate).toHaveBeenCalledTimes(1);
    expect(flowCreate.mock.calls[0][2] as { cat: string }).toMatchObject({
      cat: 'cat-1',
    });
    expect(result.reusedCategories).toBe(1);
    expect(result.createdCategories).toBe(0);
    expect(result.createdFlows).toBe(1);
  });

  test('skips already-budgeted and name-colliding departments, never erroring', async () => {
    const { tx } = fakeTx([
      budgetLock,
      emptySorts,
      {
        when: (t) => t.includes('FROM categories c'),
        rows: () => [
          { id: 'cat-1', name: 'Produce', type: 'E' }, // already has a flow
          { id: 'cat-2', name: 'Pet', type: 'I' }, // non-expense collision
        ],
      },
      {
        when: (t) => t.includes('LEFT JOIN schedules'),
        rows: () => [
          {
            flow_id: 'f-1',
            flow_name: 'Produce',
            category_id: 'cat-1',
            schedule_id: null,
            amount: null,
            is_repeating: null,
            is_weekly: null,
            interval_every: null,
            monthly_dates_count: null,
          },
          {
            // A flow named like the Frozen department, parked elsewhere.
            flow_id: 'f-2',
            flow_name: 'Frozen',
            category_id: 'cat-other',
            schedule_id: null,
            amount: null,
            is_repeating: null,
            is_weekly: null,
            interval_every: null,
            monthly_dates_count: null,
          },
        ],
      },
    ]);
    const { categoryCreate, flowCreate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [
        categorySelection('produce', 21800), // category already budgeted
        categorySelection('pet', 3000), // income category collision
        categorySelection('frozen', 4000), // flow-name collision
      ],
      account: newAccount,
    });

    expect(categoryCreate).not.toHaveBeenCalled();
    expect(flowCreate).not.toHaveBeenCalled();
    expect(result.createdFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Produce', reason: 'Already budgeted.' },
      {
        name: 'Pet',
        reason: 'An existing category with this name is not an expense.',
      },
      { name: 'Frozen', reason: 'Already budgeted.' },
    ]);
  });

  test('verifies an existing account belongs to THIS budget', async () => {
    const { tx } = fakeTx([
      budgetLock,
      emptySorts,
      {
        when: (t) => t.includes('FROM accounts a') && t.includes('a.id ='),
        rows: () => [{ id: ACCOUNT }],
      },
    ]);
    const { accountCreate, flowCreate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [categorySelection('produce', 21800)],
      account: { kind: 'existing', id: ACCOUNT },
    });

    expect(accountCreate).not.toHaveBeenCalled();
    expect(result.accountId).toBe(ACCOUNT);
    expect(result.accountCreated).toBe(false);
    expect(flowCreate.mock.calls[0][2] as { act: string }).toMatchObject({
      act: ACCOUNT,
    });
  });

  test('rejects an existing account outside this budget with 400', async () => {
    const { tx } = fakeTx([budgetLock, emptySorts]); // account query: no row
    const { flowCreate } = stubDeps(tx);

    const error = await applyBudgetProposal(USER, BUDGET, {
      selections: [categorySelection('produce', 21800)],
      account: { kind: 'existing', id: ACCOUNT },
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(400);
    expect(flowCreate).not.toHaveBeenCalled();
  });

  test('reuses a same-name account instead of creating a duplicate', async () => {
    const { tx } = fakeTx([
      budgetLock,
      emptySorts,
      {
        when: (t) => t.includes('LOWER(TRIM(a.name))'),
        rows: () => [{ id: ACCOUNT }],
      },
    ]);
    const { accountCreate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [categorySelection('produce', 21800)],
      account: newAccount,
    });

    expect(accountCreate).not.toHaveBeenCalled();
    expect(result.accountId).toBe(ACCOUNT);
    expect(result.accountCreated).toBe(false);
  });
});

describe('update (revision selections)', () => {
  test('revises through the canonical flow-update pipeline', async () => {
    const { tx } = fakeTx([budgetLock, chainMatcher()]);
    const { flowUpdate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [revisionSelection(76100)],
    });

    expect(flowUpdate).toHaveBeenCalledTimes(1);
    const [updateUser, updateFlowId] = flowUpdate.mock.calls[0];
    const updateData = flowUpdate.mock.calls[0][2] as {
      sort: number;
      sch: Array<Record<string, unknown>>;
    };
    expect([updateUser, updateFlowId]).toEqual([USER, FLOW]);
    // The current sort passes through so the flows row updates and the
    // version trigger bumps (concurrent editors get a clean 409).
    expect(updateData.sort).toBe(130);
    expect(updateData.sch).toEqual([
      {
        id: SCHEDULE,
        amt: 76100,
        rep: true,
        weekly: false,
        evy: undefined,
        beg: new Date('2026-06-01T12:00:00Z'),
        hasEnd: false,
        end: undefined,
        dts: [1], // timing preserved exactly: no cascade
        startPos: 1,
      },
    ]);
    expect(result.revisedFlows).toBe(1);
    expect(result.accountId).toBeUndefined(); // revisions never need one
  });

  test('an equal amount is skipped without touching the flow', async () => {
    const { tx } = fakeTx([budgetLock, chainMatcher({ amount: '76100' })]);
    const { flowUpdate } = stubDeps(tx);

    const result = await applyBudgetProposal(USER, BUDGET, {
      selections: [revisionSelection(76100)],
    });

    expect(flowUpdate).not.toHaveBeenCalled();
    expect(result.revisedFlows).toBe(0);
    expect(result.skipped).toEqual([
      { name: 'Dairy & eggs', reason: 'Already up to date.' },
    ]);
  });

  test('a missing chain throws 409 (stale proposal)', async () => {
    const { tx } = fakeTx([budgetLock]); // chain query: no row
    const { flowUpdate } = stubDeps(tx);

    const error = await applyBudgetProposal(USER, BUDGET, {
      selections: [revisionSelection(76100)],
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReceiptProposalApplyError);
    expect(
      (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
    ).toBe(409);
    expect(flowUpdate).not.toHaveBeenCalled();
  });

  test.each([
    ['weekly', { is_weekly: true }],
    ['quarterly', { interval_every: 3 }],
    ['second schedule added', { schedule_count: '2' }],
    ['twice a month', { monthly_dates: [1, 15] }],
    ['one-time', { is_repeating: false }],
  ])(
    'a chain that is no longer plain monthly throws 409 (%s)',
    async (_label, overrides) => {
      const { tx } = fakeTx([budgetLock, chainMatcher(overrides)]);
      const { flowUpdate } = stubDeps(tx);

      const error = await applyBudgetProposal(USER, BUDGET, {
        selections: [revisionSelection(76100)],
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ReceiptProposalApplyError);
      expect(
        (error as InstanceType<typeof ReceiptProposalApplyError>).statusCode,
      ).toBe(409);
      expect(flowUpdate).not.toHaveBeenCalled();
    },
  );
});

describe('firstMonthlyDueDate', () => {
  test('mid-month rolls to the 1st of the next month at noon', () => {
    const due = firstMonthlyDueDate(new Date(2026, 7, 6)); // Aug 6
    expect([due.getFullYear(), due.getMonth(), due.getDate()]).toEqual([
      2026,
      8,
      1, // Sep 1
    ]);
    expect(due.getHours()).toBe(12);
  });

  test('on the 1st it stays on the 1st (never already overdue)', () => {
    const due = firstMonthlyDueDate(new Date(2026, 7, 1)); // Aug 1
    expect([due.getFullYear(), due.getMonth(), due.getDate()]).toEqual([
      2026, 7, 1,
    ]);
  });

  test('December rolls into January of the next year', () => {
    const due = firstMonthlyDueDate(new Date(2026, 11, 15)); // Dec 15
    expect([due.getFullYear(), due.getMonth(), due.getDate()]).toEqual([
      2027, 0, 1,
    ]);
  });
});
