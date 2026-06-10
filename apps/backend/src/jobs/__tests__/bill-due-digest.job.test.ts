/**
 * Unit Tests: Bill Due Digest Job
 *
 * Runs the REAL shared ItemEventCalculator over fixture budget data (the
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
import { calculateItemEvents } from '@my-eb-app/shared';
import type {
  Account,
  Category,
  Item,
  ItemEventChange,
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
): Item {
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
        beg: noon('2026-01-01'),
        res: [],
        del: [],
        startPos: 1,
      },
    ],
    upd: '2026-01-01T00:00:00.000Z',
    category,
    account,
  } as Item;
}

/** Rent due on the 10th (inside the default 3-day window from Jun 9). */
const defaultBudgetData: BudgetData = {
  items: [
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
  bill_lead_days?: number;
  delivery_hour?: number;
  push_enabled?: boolean;
  types?: Record<string, { inApp?: boolean; push?: boolean }>;
}

function makeCandidate(overrides: CandidateOverrides = {}) {
  return {
    user_id: 'aaaaaaaa-0000-0000-0000-000000000001',
    timezone: 'UTC',
    bill_lead_days: 3,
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
      leadDays: 3,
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
        items: [makeItem('item-far', 'Insurance', 30_000, 25)],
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

  it('respects bill_lead_days when filtering the window', async () => {
    // Lead 1: window [Jun 9, Jun 10]; the bill due Jun 10 is included,
    // lead 14 additionally pulls in the Jun 25 insurance bill.
    const { deps: deps1, created: created1 } = makeDeps({
      candidates: [makeCandidate({ bill_lead_days: 1 })],
    });
    await runBillDueDigestJob(deps1);
    expect(created1[0].data.bills.map((b) => b.itemName)).toEqual(['Rent']);

    // Lead 14: window [Jun 9, Jun 23]; a bill on the 20th joins Rent, the
    // Jun 25 insurance stays out.
    const { deps: deps14, created: created14 } = makeDeps({
      candidates: [makeCandidate({ bill_lead_days: 14 })],
      budgetData: {
        ...defaultBudgetData,
        items: [
          ...defaultBudgetData.items,
          makeItem('item-phone', 'Phone', 6_000, 20),
        ],
      },
    });
    await runBillDueDigestJob(deps14);
    expect(created14[0].data.bills.map((b) => b.itemName)).toEqual([
      'Rent',
      'Phone',
    ]);
    expect(created14[0].data.totalAmount).toBe(126_000);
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
      // 2026-03-08 13:30 UTC = 09:30 EDT (DST started at 2am local).
      const parts = getLocalParts(
        new Date('2026-03-08T13:30:00.000Z'),
        'America/New_York',
      );
      expect(parts).toEqual({ hour: 9, date: '2026-03-08' });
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
      const items = [makeItem('item-rent', 'Rent', 120_000, 10)];
      const events = calculateItemEvents({
        items,
        changes: [
          {
            id: 'chg-1',
            budgetId: 'budget-1',
            itemId: 'item-rent',
            schId: 'sch-item-rent',
            pos: 6, // Jun 10 2026 is the 6th monthly occurrence from Jan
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
        3,
      );
      expect(bills).toEqual([]);
    });

    /**
     * Builds calculator events for a single item due Jun 10 2026 (the 6th
     * monthly occurrence, see the paid-occurrence test above) and returns
     * the digest bills for the default window.
     */
    function billsFor(item: Item, change?: Partial<ItemEventChange>) {
      const changes: ItemEventChange[] = change
        ? [
            {
              id: 'chg-1',
              budgetId: 'budget-1',
              itemId: item.id,
              schId: `sch-${item.id}`,
              pos: 6,
              upd: '2026-06-01T00:00:00.000Z',
              ...change,
            },
          ]
        : [];
      const events = calculateItemEvents({
        items: [item],
        changes,
        accounts: [account],
        categories: [expenseCategory],
        forecastMonths: 2,
      });
      return selectDueBills(
        events,
        { id: 'budget-1', name: 'Home' },
        '2026-06-09',
        3,
      );
    }

    function makeTrackedItem(): Item {
      return { ...makeItem('item-groc', 'Groceries', 10_000, 10), trk: true };
    }

    it('reports actual spend for tracked items whose transactions exceed budget', () => {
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
  });
});
