/**
 * Unit Tests: Bill Due Digest Job
 *
 * Runs the REAL shared FlowEventCalculator over fixture budget data (the
 * characterization snapshots in packages/shared pin its behavior), with
 * SQL/repository/notification dependencies injected.
 */

process.env.TZ = 'UTC';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  setSystemTime,
} from 'bun:test';
import type { Sql } from 'postgres';
import {
  addDaysToIsoDate,
  getLocalParts,
  runBillDueDigestJob,
  selectDueBills,
  type BillDueDigestJobDeps,
  type BudgetData,
} from '../bill-due-digest.job';
import { calculateFlowEvents } from '@my-eb-app/shared';
import type {
  Account,
  Category,
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type { BillDueDigestData } from '@my-eb-app/shared/schemas';

// Frozen "now": 2026-06-09 09:30 UTC. UTC users with the default delivery
// hour (9) match this run; digestDate is 2026-06-09.
const FROZEN_NOW = new Date('2026-06-09T09:30:00.000Z');

const account: Account = {
  id: 'acc-1',
  bgt: 'budget-1',
  nm: 'Checking',
  bal: 100_000,
  sort: 1,
  typ: 'checking',
  upd: '2026-01-01T00:00:00.000Z',
};

const expenseCategory: Category = {
  id: 'cat-e',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Bills',
  sort: 1,
  upd: '2026-01-01T00:00:00.000Z',
};

const incomeCategory: Category = {
  id: 'cat-i',
  bgt: 'budget-1',
  typ: 'I',
  nm: 'Income',
  sort: 2,
  upd: '2026-01-01T00:00:00.000Z',
};

function noon(date: string): Date {
  return new Date(`${date}T12:00:00.000Z`);
}

function makeItem(
  id: string,
  nm: string,
  amt: number,
  dayOfMonth: number,
  category: Category = expenseCategory,
  beg: Date = noon('2026-06-01'),
): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm,
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: [
      {
        id: `sch-${id}`,
        amt,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [dayOfMonth],
        beg,
        res: [],
        del: [],
        startPos: 1,
      },
    ],
    upd: '2026-01-01T00:00:00.000Z',
    category,
    account,
  } as Flow;
}

/** Rent due on the 10th (inside the default 3-day window from Jun 9). */
const defaultBudgetData: BudgetData = {
  flows: [
    makeItem('item-rent', 'Rent', 120_000, 10),
    makeItem('item-far', 'Insurance', 30_000, 25), // outside window
    makeItem('item-salary', 'Salary', 500_000, 11, incomeCategory), // income
  ],
  changes: [],
  accounts: [account],
  categories: [expenseCategory, incomeCategory],
};

interface CandidateOverrides {
  user_id?: string;
  timezone?: string;
  digest_frequency?: 'daily' | 'weekly';
  digest_weekday?: number;
  include_past_due?: boolean;
  delivery_hour?: number;
  push_enabled?: boolean;
  types?: Record<string, { inApp?: boolean; push?: boolean }>;
}

function makeCandidate(overrides: CandidateOverrides = {}) {
  return {
    user_id: 'aaaaaaaa-0000-0000-0000-000000000001',
    timezone: 'UTC',
    digest_frequency: 'daily' as 'daily' | 'weekly',
    digest_weekday: 1,
    include_past_due: false,
    delivery_hour: 9,
    push_enabled: false,
    types: {},
    ...overrides,
  };
}

/**
 * Tagged-template SQL mock routed by query text:
 * users batches (keyset), notifications pre-check, budgets list.
 */
function makeSqlMock(options: {
  candidates: ReturnType<typeof makeCandidate>[];
  existingDigest?: boolean;
  budgets?: Array<{ id: string; name: string }>;
}) {
  const userBatches = [options.candidates, []];
  const fn = (strings: TemplateStringsArray) => {
    const query = strings.join(' ');
    if (query.includes('FROM users')) {
      return Promise.resolve(userBatches.shift() ?? []);
    }
    if (query.includes('FROM notifications')) {
      return Promise.resolve(options.existingDigest ? [{ exists: true }] : []);
    }
    if (query.includes('FROM budgets')) {
      return Promise.resolve(
        options.budgets ?? [{ id: 'budget-1', name: 'Home' }],
      );
    }
    return Promise.resolve([]);
  };
  return fn as unknown as Sql;
}

function makeDeps(options: {
  candidates: ReturnType<typeof makeCandidate>[];
  existingDigest?: boolean;
  budgets?: Array<{ id: string; name: string }>;
  budgetData?: BudgetData;
  createResult?: boolean;
}) {
  const created: Array<{
    pgUserId: string;
    data: BillDueDigestData;
    firebaseUid?: string;
  }> = [];
  const deps: BillDueDigestJobDeps = {
    sql: makeSqlMock(options),
    loadBudgetData: mock(() =>
      Promise.resolve(options.budgetData ?? defaultBudgetData),
    ),
    createDigest: mock(
      (pgUserId: string, data: BillDueDigestData, firebaseUid?: string) => {
        created.push({ pgUserId, data, firebaseUid });
        return Promise.resolve(options.createResult ?? true);
      },
    ),
    getFirebaseUid: mock(() => Promise.resolve('firebase-uid-1')),
    now: () => FROZEN_NOW,
  };
  return { deps, created };
}

describe('bill-due-digest job', () => {
  beforeEach(() => {
    setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    setSystemTime();
  });

  it('creates one digest with the in-window expense bills only', async () => {
    const { deps, created } = makeDeps({ candidates: [makeCandidate()] });

    const result = await runBillDueDigestJob(deps);

    expect(result).toMatchObject({
      processed: 1,
      digestsCreated: 1,
      skipped: 0,
      failed: 0,
      hasMore: false,
    });
    expect(created).toHaveLength(1);
    expect(created[0].firebaseUid).toBe('firebase-uid-1');
    expect(created[0].data).toEqual({
      digestDate: '2026-06-09',
      leadDays: 1,
      totalAmount: 120_000,
      bills: [
        {
          budgetId: 'budget-1',
          budgetName: 'Home',
          itemId: 'item-rent',
          itemName: 'Rent',
          amount: 120_000,
          dueDate: '2026-06-10',
        },
      ],
    });
  });

  it('computes a shared budget once and reuses it across users in the run', async () => {
    const { deps } = makeDeps({
      candidates: [
        makeCandidate({ user_id: 'aaaaaaaa-0000-0000-0000-000000000001' }),
        makeCandidate({ user_id: 'aaaaaaaa-0000-0000-0000-000000000002' }),
      ],
      budgets: [{ id: 'budget-1', name: 'Home' }],
    });

    const result = await runBillDueDigestJob(deps);

    // Each user still gets their own digest...
    expect(result.digestsCreated).toBe(2);
    expect(deps.createDigest).toHaveBeenCalledTimes(2);
    // ...but the shared budget is loaded and calculated only once for the run.
    expect(deps.loadBudgetData).toHaveBeenCalledTimes(1);
  });

  it('includes unpaid overdue bills when the user opts in to past-due', async () => {
    // Day-15 from April: May 15 is 25 days overdue, inside both the 30-day
    // lookback and the calculator floor; Apr 15 is beyond both.
    const { deps, created } = makeDeps({
      candidates: [makeCandidate({ include_past_due: true })],
      budgetData: {
        flows: [
          makeItem(
            'item-old',
            'Rent',
            120_000,
            15,
            expenseCategory,
            noon('2026-04-01'),
          ),
        ],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
      },
    });

    await runBillDueDigestJob(deps);

    expect(created).toHaveLength(1);
    expect(created[0].data.bills.map((b) => b.dueDate)).toEqual(['2026-05-15']);
  });

  it('omits overdue bills when the user has not opted in to past-due', async () => {
    // Same overdue-only budget, but include_past_due is off (the default), so
    // the daily window [Jun 9, Jun 10] catches nothing and no digest is sent.
    const { deps, created } = makeDeps({
      candidates: [makeCandidate({ include_past_due: false })],
      budgetData: {
        flows: [
          makeItem(
            'item-old',
            'Rent',
            120_000,
            15,
            expenseCategory,
            noon('2026-04-01'),
          ),
        ],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
      },
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
  });

  it('skips a weekly digest on a non-matching weekday', async () => {
    const weekday = new Date('2026-06-09T12:00:00.000Z').getUTCDay();
    const { deps, created } = makeDeps({
      candidates: [
        makeCandidate({
          digest_frequency: 'weekly',
          digest_weekday: (weekday + 1) % 7, // not today's weekday
        }),
      ],
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
    expect(deps.loadBudgetData).not.toHaveBeenCalled();
  });

  it('skips users whose local hour does not match their delivery hour', async () => {
    const { deps, created } = makeDeps({
      candidates: [makeCandidate({ delivery_hour: 15 })],
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(result.digestsCreated).toBe(0);
    expect(created).toHaveLength(0);
    expect(deps.loadBudgetData).not.toHaveBeenCalled();
  });

  it('skips users who opted out of BOTH digest channels', async () => {
    const { deps, created } = makeDeps({
      candidates: [
        makeCandidate({
          push_enabled: true,
          types: { bill_due_digest: { inApp: false, push: false } },
        }),
      ],
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
  });

  it('still generates when in-app is off but push is on (one channel suffices)', async () => {
    const { deps, created } = makeDeps({
      candidates: [
        makeCandidate({
          push_enabled: true,
          types: { bill_due_digest: { inApp: false, push: true } },
        }),
      ],
    });

    await runBillDueDigestJob(deps);

    expect(created).toHaveLength(1);
  });

  it('treats a user with no prefs row as in-app-enabled (default ON)', async () => {
    const { deps, created } = makeDeps({
      candidates: [makeCandidate({ push_enabled: false, types: {} })],
    });

    await runBillDueDigestJob(deps);

    expect(created).toHaveLength(1);
  });

  it('creates nothing when zero bills are due (no "all clear" noise)', async () => {
    const { deps, created } = makeDeps({
      candidates: [makeCandidate()],
      budgetData: {
        flows: [makeItem('item-far', 'Insurance', 30_000, 25)],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
      },
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
  });

  it('skips the heavy work when a digest for today already exists', async () => {
    const { deps, created } = makeDeps({
      candidates: [makeCandidate()],
      existingDigest: true,
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.skipped).toBe(1);
    expect(created).toHaveLength(0);
    expect(deps.loadBudgetData).not.toHaveBeenCalled();
  });

  it('counts an ON-CONFLICT-suppressed insert as skipped, not created', async () => {
    const { deps } = makeDeps({
      candidates: [makeCandidate()],
      createResult: false,
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.digestsCreated).toBe(0);
    expect(result.skipped).toBe(1);
  });

  it('continues after a per-user failure and reports it', async () => {
    const good = makeCandidate({
      user_id: 'aaaaaaaa-0000-0000-0000-000000000002',
    });
    const bad = makeCandidate({
      user_id: 'aaaaaaaa-0000-0000-0000-000000000001',
    });
    const { deps, created } = makeDeps({ candidates: [bad, good] });
    let call = 0;
    deps.loadBudgetData = mock(() => {
      call++;
      if (call === 1) return Promise.reject(new Error('boom'));
      return Promise.resolve(defaultBudgetData);
    });

    const result = await runBillDueDigestJob(deps);

    expect(result.failed).toBe(1);
    expect(result.digestsCreated).toBe(1);
    expect(created[0].pgUserId).toBe(good.user_id);
  });

  it('uses the frequency window: daily covers today and tomorrow, weekly 7 days', async () => {
    // Daily: window [Jun 9, Jun 10]. Only Rent (due Jun 10) qualifies; the
    // Jun 25 insurance is well outside.
    const { deps: depsDaily, created: createdDaily } = makeDeps({
      candidates: [makeCandidate({ digest_frequency: 'daily' })],
    });
    await runBillDueDigestJob(depsDaily);
    expect(createdDaily[0].data.bills.map((b) => b.itemName)).toEqual(['Rent']);
    expect(createdDaily[0].data.leadDays).toBe(1);

    // Weekly: window [Jun 9, Jun 16], fired on the digest's weekday. A bill due
    // Jun 15 joins Rent; the Jun 25 insurance stays out.
    const weekday = new Date('2026-06-09T12:00:00.000Z').getUTCDay();
    const { deps: depsWeekly, created: createdWeekly } = makeDeps({
      candidates: [
        makeCandidate({ digest_frequency: 'weekly', digest_weekday: weekday }),
      ],
      budgetData: {
        ...defaultBudgetData,
        flows: [
          ...defaultBudgetData.flows,
          makeItem('item-phone', 'Phone', 6_000, 15),
        ],
      },
    });
    await runBillDueDigestJob(depsWeekly);
    expect(createdWeekly[0].data.bills.map((b) => b.itemName)).toEqual([
      'Rent',
      'Phone',
    ]);
    expect(createdWeekly[0].data.leadDays).toBe(7);
    expect(createdWeekly[0].data.totalAmount).toBe(126_000);
  });

  describe('timezones', () => {
    it('matches Pacific/Auckland users exactly when their local hour is 9', async () => {
      // 2026-06-09 21:30 UTC = 2026-06-10 09:30 in Auckland (NZST, +12).
      const aucklandNow = new Date('2026-06-09T21:30:00.000Z');
      const { deps, created } = makeDeps({
        candidates: [makeCandidate({ timezone: 'Pacific/Auckland' })],
      });
      deps.now = () => aucklandNow;
      setSystemTime(aucklandNow);

      await runBillDueDigestJob(deps);

      expect(created).toHaveLength(1);
      // digestDate is the user's LOCAL date, one day ahead of UTC.
      expect(created[0].data.digestDate).toBe('2026-06-10');
    });

    it('does not match Auckland users an hour earlier or later', async () => {
      for (const iso of [
        '2026-06-09T20:30:00.000Z',
        '2026-06-09T22:30:00.000Z',
      ]) {
        const { deps, created } = makeDeps({
          candidates: [makeCandidate({ timezone: 'Pacific/Auckland' })],
        });
        deps.now = () => new Date(iso);
        setSystemTime(new Date(iso));
        await runBillDueDigestJob(deps);
        expect(created).toHaveLength(0);
      }
    });

    it('falls back to UTC for a malformed timezone instead of failing', async () => {
      const { deps, created } = makeDeps({
        candidates: [makeCandidate({ timezone: 'Not/AZone' })],
      });

      const result = await runBillDueDigestJob(deps);

      expect(result.failed).toBe(0);
      expect(created).toHaveLength(1);
      expect(created[0].data.digestDate).toBe('2026-06-09');
    });
  });

  describe('getLocalParts', () => {
    it('handles a DST-start morning in America/New_York', () => {
      // 2026-03-08 13:30 UTC = 09:30 EDT (DST started at 2am local). The
      // DST-start date is the 2nd Sunday of March, so weekday is 0 (Sunday).
      const parts = getLocalParts(
        new Date('2026-03-08T13:30:00.000Z'),
        'America/New_York',
      );
      expect(parts).toEqual({ hour: 9, date: '2026-03-08', weekday: 0 });
    });

    it('never reports hour 24 at midnight', () => {
      const parts = getLocalParts(new Date('2026-06-09T00:30:00.000Z'), 'UTC');
      expect(parts.hour).toBe(0);
    });
  });

  describe('addDaysToIsoDate', () => {
    it('crosses month and year boundaries', () => {
      expect(addDaysToIsoDate('2026-06-29', 3)).toBe('2026-07-02');
      expect(addDaysToIsoDate('2026-12-30', 3)).toBe('2027-01-02');
      expect(addDaysToIsoDate('2026-02-27', 3)).toBe('2026-03-02');
    });
  });

  describe('selectDueBills', () => {
    it('excludes paid occurrences (change sts=P) from the digest', () => {
      const flows = [makeItem('item-rent', 'Rent', 120_000, 10)];
      const events = calculateFlowEvents({
        flows,
        changes: [
          {
            id: 'chg-1',
            budgetId: 'budget-1',
            itemId: 'item-rent',
            schId: 'sch-item-rent',
            pos: 1, // Jun 10 2026 is the only in-window occurrence (schedule starts Jun 1)
            sts: 'P',
            upd: '2026-06-01T00:00:00.000Z',
          },
        ],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });

      const bills = selectDueBills(
        events,
        { id: 'budget-1', name: 'Home' },
        '2026-06-09',
        { upcomingDays: 3, pastDueDays: 30 },
      );
      expect(bills).toEqual([]);
    });

    /**
     * Builds calculator events for a single item due Jun 10 2026 (its only
     * in-window occurrence; the fixture schedules start Jun 1) and returns the
     * digest bills for the default window.
     */
    function billsFor(item: Flow, change?: Partial<FlowEventChange>) {
      const changes: FlowEventChange[] = change
        ? [
            {
              id: 'chg-1',
              budgetId: 'budget-1',
              itemId: item.id,
              schId: `sch-${item.id}`,
              pos: 1,
              upd: '2026-06-01T00:00:00.000Z',
              ...change,
            },
          ]
        : [];
      const events = calculateFlowEvents({
        flows: [item],
        changes,
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });
      return selectDueBills(
        events,
        { id: 'budget-1', name: 'Home' },
        '2026-06-09',
        { upcomingDays: 3, pastDueDays: 30 },
      );
    }

    function makeTrackedItem(): Flow {
      return {
        ...makeItem('item-groc', 'Groceries', 10_000, 10),
        prg: true,
        rng: true,
      };
    }

    it('reports actual spend for tracked flows whose transactions exceed budget', () => {
      // txTotal sums ABSOLUTE tx amounts: 5600 + |-10000| = 15600 > 10000,
      // so effAmt = max(budget, txTotal) = 15600.
      const bills = billsFor(makeTrackedItem(), {
        txs: [
          { id: 'tx-1', amount: 5_600, date: noon('2026-06-05') },
          { id: 'tx-2', amount: -10_000, date: noon('2026-06-07') },
        ],
      });

      expect(bills).toHaveLength(1);
      expect(bills[0].amount).toBe(15_600);
    });

    it('keeps the budgeted amount when tracked transactions total less than budget', () => {
      const bills = billsFor(makeTrackedItem(), {
        txs: [{ id: 'tx-1', amount: 4_000, date: noon('2026-06-05') }],
      });

      expect(bills).toHaveLength(1);
      expect(bills[0].amount).toBe(10_000);
    });

    it('honors a change.amt override on a non-tracked item', () => {
      const bills = billsFor(makeItem('item-gym', 'Gym', 5_000, 10), {
        amt: 7_500,
      });

      expect(bills).toHaveLength(1);
      expect(bills[0].amount).toBe(7_500);
    });

    it('reports the schedule amount for a plain item with no changes', () => {
      const bills = billsFor(makeItem('item-rent', 'Rent', 120_000, 10));

      expect(bills).toHaveLength(1);
      expect(bills[0]).toMatchObject({
        itemId: 'item-rent',
        amount: 120_000,
        dueDate: '2026-06-10',
      });
    });

    it('includes an unpaid bill overdue within the past-due lookback', () => {
      // Day-15 schedule from April: May 15 (25 days before the Jun 9 digest
      // date) is unpaid and inside the 30-day lookback; Jun 15 is past the
      // 3-day lead window.
      const item = makeItem(
        'item-old',
        'Rent',
        120_000,
        15,
        expenseCategory,
        noon('2026-04-01'),
      );
      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });
      const bills = selectDueBills(
        events,
        { id: 'budget-1', name: 'Home' },
        '2026-06-09',
        { upcomingDays: 3, pastDueDays: 30 },
      );
      expect(bills.map((b) => b.dueDate)).toEqual(['2026-05-15']);
    });

    it('excludes occurrences older than the past-due lookback', () => {
      // Day-9 schedule from April: May 9 is 31 days before the Jun 9 digest
      // date (one day beyond the 30-day lookback) and must be excluded; Jun 9
      // (due today) stays.
      const item = makeItem(
        'item-b',
        'Rent',
        120_000,
        9,
        expenseCategory,
        noon('2026-04-01'),
      );
      const events = calculateFlowEvents({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });
      const bills = selectDueBills(
        events,
        { id: 'budget-1', name: 'Home' },
        '2026-06-09',
        { upcomingDays: 3, pastDueDays: 30 },
      );
      expect(bills.map((b) => b.dueDate)).toEqual(['2026-06-09']);
    });
  });
});
