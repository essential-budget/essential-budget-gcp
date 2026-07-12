/**
 * CHARACTERIZATION TESTS for FlowEventCalculator.
 *
 * These snapshots pin the CURRENT behavior of calculateFlowEvents for a
 * representative fixture set. They exist because the backend bill-due
 * digest job (apps/backend/src/jobs/bill-due-digest.job.ts) runs this same
 * shared code: any accidental behavior drift must fail CI on the frontend
 * test path, not surface in production digests.
 *
 * RULES (docs/plans/push-notifications-plan.md section 7.2a): the
 * calculator is not moved, renamed, split, refactored, or behavior-changed.
 * If a snapshot here changes, that is a deliberate product decision
 * reviewed against every frontend call site, never a side effect.
 */

// Pin the process timezone BEFORE any Date work: the calculator anchors
// "today" via DateUtils.toDateAtNoon(new Date()), which reads local time.
process.env.TZ = 'UTC';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateFlowEvents } from './FlowEventCalculator';
import type {
  Account,
  Category,
  Flow,
  FlowEvent,
  FlowEventChange,
  Schedule,
} from '../types/budget-tracker';
import { FlowEventStatus } from '../types/budget-tracker';

const FROZEN_NOW = new Date('2026-06-09T12:00:00.000Z');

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
  id: 'cat-expense',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Bills',
  sort: 1,
  upd: '2026-01-01T00:00:00.000Z',
};

const incomeCategory: Category = {
  id: 'cat-income',
  bgt: 'budget-1',
  typ: 'I',
  nm: 'Income',
  sort: 2,
  upd: '2026-01-01T00:00:00.000Z',
};

const accounts = [account];
const categories = [expenseCategory, incomeCategory];

function makeItem(
  id: string,
  nm: string,
  schedules: Schedule[],
  category: Category = expenseCategory,
): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm,
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: schedules,
    upd: '2026-01-01T00:00:00.000Z',
    category,
    account,
  } as Flow;
}

function noon(date: string): Date {
  return new Date(`${date}T12:00:00.000Z`);
}

/**
 * Project events onto stable scalar fields. Object references (item,
 * schedule, change) and array fields owned by other layers (totals) are
 * excluded so the snapshot pins calculator behavior, not fixture identity.
 */
function project(events: FlowEvent[]) {
  return events.map((e) => ({
    id: e.id,
    index: e.index,
    schId: e.schId,
    pos: e.pos,
    nm: e.nm,
    displayName: e.displayName,
    sort: e.sort,
    amt: e.amt,
    effAmt: e.effAmt,
    remAmt: e.remAmt,
    actAmt: e.actAmt,
    txTotal: e.txTotal,
    sts: e.sts,
    dueOn: e.dueOn.toISOString(),
    payOn: e.payOn.toISOString(),
    adj: e.adj,
    pdOn: e.pdOn ? e.pdOn.toISOString() : undefined,
    hasChange: Boolean(e.change),
  }));
}

describe('FlowEventCalculator characterization (frozen at 2026-06-09 UTC)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('monthly schedule on the 1st and 15th with an end date', () => {
    const item = makeItem('item-rent', 'Rent', [
      {
        id: 'sch-rent',
        amt: 120_000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1, 15],
        beg: noon('2026-06-01'),
        hasEnd: true,
        end: noon('2026-08-31'),
        res: [],
        del: [],
        startPos: 1,
      },
    ]);

    const events = calculateFlowEvents({
      flows: [item],
      changes: [],
      accounts,
      categories,
      forecastMonths: 6,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('monthly schedule on day 32 (last day of month, incl. short months)', () => {
    const item = makeItem('item-cc', 'Last Day Bill', [
      {
        id: 'sch-cc',
        amt: 5_000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [32],
        beg: noon('2026-01-15'),
        res: [],
        del: [],
        startPos: 1,
      },
    ]);

    const events = calculateFlowEvents({
      flows: [item],
      changes: [],
      accounts,
      categories,
      forecastMonths: 4,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('weekly schedule on Monday and Friday', () => {
    const item = makeItem('item-gym', 'Gym', [
      {
        id: 'sch-gym',
        amt: 1_500,
        rep: true,
        weekly: true,
        evy: 1,
        // 1=Sunday .. 7=Saturday; Monday=2, Friday=6
        dys: [2, 6],
        beg: noon('2026-06-01'),
        res: [],
        del: [],
        startPos: 1,
      },
    ]);

    const events = calculateFlowEvents({
      flows: [item],
      changes: [],
      accounts,
      categories,
      forecastMonths: 1,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('biweekly interval (every 2 weeks) and quarterly interval (every 3 months)', () => {
    const flows = [
      makeItem(
        'item-pay',
        'Paycheck',
        [
          {
            id: 'sch-pay',
            amt: 250_000,
            rep: true,
            weekly: true,
            evy: 2,
            dys: [6],
            beg: noon('2026-06-05'),
            res: [],
            del: [],
            startPos: 1,
          },
        ],
        incomeCategory,
      ),
      makeItem('item-water', 'Water Bill', [
        {
          id: 'sch-water',
          amt: 9_000,
          rep: true,
          weekly: false,
          evy: 3,
          dts: [10],
          beg: noon('2026-06-10'),
          res: [],
          del: [],
          startPos: 1,
        },
      ]),
    ];

    const events = calculateFlowEvents({
      flows,
      changes: [],
      accounts,
      categories,
      forecastMonths: 7,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('one-time schedules inside and outside the forecast window', () => {
    const item = makeItem('item-once', 'Annual Fee', [
      {
        id: 'sch-once-soon',
        amt: 12_000,
        rep: false,
        on: noon('2026-06-11'),
        res: [],
        del: [],
        startPos: 1,
      },
      {
        id: 'sch-once-far',
        amt: 99_000,
        rep: false,
        on: noon('2027-09-01'),
        res: [],
        del: [],
        startPos: 1,
      },
    ]);

    const events = calculateFlowEvents({
      flows: [item],
      changes: [],
      accounts,
      categories,
      forecastMonths: 2,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('resolved and deleted display positions with a startPos offset', () => {
    const item = makeItem('item-net', 'Internet', [
      {
        id: 'sch-net',
        amt: 7_000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [20],
        beg: noon('2026-06-01'),
        // startPos 5: first generated occurrence displays as position 5.
        startPos: 5,
        // Position 5 resolved (kept, sts R), position 6 deleted (omitted).
        res: [5],
        del: [6],
      },
    ]);

    const events = calculateFlowEvents({
      flows: [item],
      changes: [],
      accounts,
      categories,
      forecastMonths: 4,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('item_event_changes overrides: amount, payOn move, paid and deleted status', () => {
    const item = makeItem('item-elec', 'Electricity', [
      {
        id: 'sch-elec',
        amt: 10_000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [12],
        beg: noon('2026-06-01'),
        res: [],
        del: [],
        startPos: 1,
      },
    ]);

    const changes: FlowEventChange[] = [
      {
        id: 'chg-1',
        budgetId: 'budget-1',
        itemId: 'item-elec',
        schId: 'sch-elec',
        pos: 1,
        amt: 11_550,
        payOn: noon('2026-06-14'),
        nm: 'Electricity (summer rate)',
        upd: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 'chg-2',
        budgetId: 'budget-1',
        itemId: 'item-elec',
        schId: 'sch-elec',
        pos: 2,
        sts: FlowEventStatus.Paid,
        pdOn: noon('2026-07-10'),
        upd: '2026-07-01T00:00:00.000Z',
      },
      {
        id: 'chg-3',
        budgetId: 'budget-1',
        itemId: 'item-elec',
        schId: 'sch-elec',
        pos: 3,
        sts: FlowEventStatus.Deleted,
        upd: '2026-08-01T00:00:00.000Z',
      },
    ];

    const events = calculateFlowEvents({
      flows: [item],
      changes,
      accounts,
      categories,
      forecastMonths: 4,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('income sign vs expense sign in a mixed set, sorted output', () => {
    const flows = [
      makeItem(
        'item-salary',
        'Salary',
        [
          {
            id: 'sch-salary',
            amt: 300_000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            beg: noon('2026-06-01'),
            res: [],
            del: [],
            startPos: 1,
          },
        ],
        incomeCategory,
      ),
      makeItem('item-rent2', 'Rent', [
        {
          id: 'sch-rent2',
          amt: 120_000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: noon('2026-06-01'),
          res: [],
          del: [],
          startPos: 1,
        },
      ]),
    ];

    const events = calculateFlowEvents({
      flows,
      changes: [],
      accounts,
      categories,
      forecastMonths: 2,
    });

    expect(project(events)).toMatchSnapshot();
  });

  it('returns [] for no flows', () => {
    const events = calculateFlowEvents({
      flows: [],
      changes: [],
      accounts,
      categories,
      forecastMonths: 3,
    });
    expect(events).toEqual([]);
  });
});
