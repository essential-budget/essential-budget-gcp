/**
 * Fixture tests for the receipt budget proposal engine (receipt-first
 * workflow). Pin the locked D8/D9/D10 behavior:
 * - the unlock fires at EXACTLY span >= 14 days AND receipts >= 10 AND
 *   >= 2 proposable departments (>= 4 receipts each), never below;
 * - < 2 full calendar months -> daily rate scaled to a month ('early');
 *   >= 2 full months -> median of monthly totals over the FULL months,
 *   zero months included ('median');
 * - every amount rounds UP to the next whole dollar;
 * - update mode proposes ONLY changes (new categories, amount revisions on
 *   cleanly matched structure) and never guesses at user-shaped structure.
 *
 * Every payload is parsed through ReceiptBudgetProposalSchema so the engine
 * can never drift from the wire contract.
 */

import { describe, test, expect } from 'bun:test';
import {
  computeBudgetProposal,
  fullCalendarMonths,
  type ExistingStructure,
  type ExistingFlowLite,
  type ExistingCategoryLite,
  type ExistingScheduleLite,
} from '../receipt-budget.compute';
import type {
  ReportFacts,
  ReportReceipt,
  ReportLine,
} from '../receipt-reports.compute';
import {
  ReceiptBudgetProposalSchema,
  type ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';

// --- fixtures ---------------------------------------------------------------

let nextId = 0;

/** One receipt fully covered by one line of `prod` (or lineless). */
function receiptOf(
  date: string,
  totalCents: number,
  prod: string | null,
): { receipt: ReportReceipt; lines: ReportLine[] } {
  nextId += 1;
  const id = `r${nextId}`;
  const receipt: ReportReceipt = {
    id,
    date,
    merchant: 'kroger',
    merchantDisplay: 'Kroger',
    totalCents,
    cur: 'USD',
  };
  const lines: ReportLine[] =
    prod === null
      ? []
      : [
          {
            rcptId: id,
            prod,
            name: prod,
            qty: 1,
            unit: null,
            unitPriceCents: null,
            totalCents,
            isDiscount: false,
          },
        ];
  return { receipt, lines };
}

function factsOf(
  seeds: Array<{ receipt: ReportReceipt; lines: ReportLine[] }>,
): ReportFacts {
  return {
    receipts: seeds.map((s) => s.receipt),
    lines: seeds.flatMap((s) => s.lines),
  };
}

const EMPTY: ExistingStructure = { categories: [], flows: [] };

function category(
  overrides: Partial<ExistingCategoryLite> & { id: string; nm: string },
): ExistingCategoryLite {
  return { typ: 'E', ...overrides };
}

/** A plain monthly schedule (repeats every 1 month, no dts) by default. */
function schedule(
  overrides: Partial<ExistingScheduleLite> & { id: string },
): ExistingScheduleLite {
  return {
    amt: 5000,
    repeating: true,
    weekly: false,
    intervalEvery: null,
    monthlyDatesCount: 0,
    ...overrides,
  };
}

function flow(
  overrides: Partial<ExistingFlowLite> & { id: string; catId: string },
): ExistingFlowLite {
  return {
    nm: overrides.id,
    schedules: [schedule({ id: `${overrides.id}-s1` })],
    ...overrides,
  };
}

/** Compute + parse: the schema is part of every assertion. */
function propose(
  facts: ReportFacts,
  structure: ExistingStructure = EMPTY,
  cur = 'USD',
): ReceiptBudgetProposal {
  return ReceiptBudgetProposalSchema.parse(
    computeBudgetProposal(facts, structure, cur),
  );
}

/** N receipts of `prod`, one per day starting at 2026-06-`startDay`. */
function daily(
  prod: string,
  n: number,
  startDay: number,
  totalCents = 1000,
): Array<{ receipt: ReportReceipt; lines: ReportLine[] }> {
  return Array.from({ length: n }, (_, i) =>
    receiptOf(
      `2026-06-${String(startDay + i).padStart(2, '0')}`,
      totalCents,
      prod,
    ),
  );
}

// --- unlock thresholds (D8 edges) -------------------------------------------

describe('unlock thresholds', () => {
  test('ready at exactly 14 days, 10 receipts, 2 proposable departments', () => {
    // 5 milk (dairy-eggs) + 5 apples (produce), 2026-06-01..06-14 inclusive.
    const seeds = [
      ...daily('milk', 5, 1, 6000),
      ...daily('apples', 5, 10, 4000),
    ];
    const result = propose(factsOf(seeds));
    expect(result.state).toBe('ready');
    expect(result.progress).toEqual({
      receipts: 10,
      spanDays: 14,
      proposableDepartments: 2,
    });
    expect(result.update).toBeNull();
    expect(result.proposals.map((p) => p.dept)).toEqual([
      'dairy-eggs',
      'produce',
    ]);
  });

  test('a 13-day span stays collecting', () => {
    // Same receipts compressed into 06-01..06-13.
    const seeds = [
      ...daily('milk', 5, 1, 6000),
      ...daily('apples', 5, 9, 4000),
    ];
    const result = propose(factsOf(seeds));
    expect(result.progress.spanDays).toBe(13);
    expect(result.state).toBe('collecting');
    expect(result.proposals).toEqual([]);
    expect(result.update).toBeNull();
  });

  test('9 receipts stay collecting despite span and departments', () => {
    const seeds = [...daily('milk', 5, 1), ...daily('apples', 4, 11)];
    const result = propose(factsOf(seeds));
    expect(result.progress).toEqual({
      receipts: 9,
      spanDays: 14,
      proposableDepartments: 2,
    });
    expect(result.state).toBe('collecting');
  });

  test('one proposable department stays collecting', () => {
    // 9 milk + 1 apple: produce has 1 receipt (< 4), so only dairy-eggs counts.
    const seeds = [...daily('milk', 9, 1), ...daily('apples', 1, 14)];
    const result = propose(factsOf(seeds));
    expect(result.progress.proposableDepartments).toBe(1);
    expect(result.state).toBe('collecting');
  });

  test('a department needs exactly 4 receipts to be proposable', () => {
    // 7 milk + 3 apples: produce at 3 is below the floor.
    const three = [...daily('milk', 7, 1), ...daily('apples', 3, 12)];
    expect(propose(factsOf(three)).progress.proposableDepartments).toBe(1);
    // 6 milk + 4 apples: produce reaches the floor.
    const four = [...daily('milk', 6, 1), ...daily('apples', 4, 11)];
    const result = propose(factsOf(four));
    expect(result.progress.proposableDepartments).toBe(2);
    expect(result.state).toBe('ready');
  });
});

// --- amounts (D9) -----------------------------------------------------------

describe('amounts', () => {
  test('early estimate: daily rate scaled to a month, rounded up to a dollar', () => {
    // 06-01..06-14 (14 days, no full month). Milk total 30000c:
    // 30000 * (365/12) / 14 = 65178.57c -> ceil to $652.00.
    const seeds = [
      ...daily('milk', 5, 1, 6000),
      ...daily('apples', 5, 10, 4000),
    ];
    const result = propose(factsOf(seeds));
    const milk = result.proposals.find((p) => p.dept === 'dairy-eggs')!;
    expect(milk.amountCents).toBe(65200);
    expect(milk.observedTotalCents).toBe(30000);
    expect(milk.name).toBe('Dairy & eggs');
    expect(milk.basis).toEqual({
      receipts: 5,
      firstDate: '2026-06-01',
      lastDate: '2026-06-14',
      spanDays: 14,
      method: 'early',
      months: 0,
    });
    // Apples: 20000 * (365/12) / 14 = 43452.38c -> $435.00.
    const apples = result.proposals.find((p) => p.dept === 'produce')!;
    expect(apples.amountCents).toBe(43500);
    // Largest amount first.
    expect(result.proposals[0].dept).toBe('dairy-eggs');
  });

  test('median of monthly totals over full months, zero months included', () => {
    const seeds = [
      // Partial edge months (must NOT feed the median).
      receiptOf('2026-03-20', 99000, 'milk'),
      receiptOf('2026-07-05', 88000, 'milk'),
      // April (full): 10000. May (full): milk 0 (apples keep the month
      // observed). June (full): 4000.
      receiptOf('2026-04-05', 6000, 'milk'),
      receiptOf('2026-04-20', 4000, 'milk'),
      receiptOf('2026-05-10', 3000, 'apples'),
      receiptOf('2026-05-20', 3000, 'apples'),
      receiptOf('2026-06-08', 4000, 'milk'),
      receiptOf('2026-06-20', 2000, 'apples'),
      receiptOf('2026-06-25', 2500, 'apples'),
      // Tenth receipt (unlock floor), in a partial month.
      receiptOf('2026-07-06', 1000, 'apples'),
    ];
    const result = propose(factsOf(seeds));
    const milk = result.proposals.find((p) => p.dept === 'dairy-eggs')!;
    // Full months Apr/May/Jun -> milk [10000, 0, 4000], median 4000 = $40.
    expect(milk.amountCents).toBe(4000);
    expect(milk.basis.method).toBe('median');
    expect(milk.basis.months).toBe(3);
    // The giant partial-month receipts still count toward the observed total
    // and receipt count (disclosure), just not the median.
    expect(milk.observedTotalCents).toBe(99000 + 88000 + 6000 + 4000 + 4000);
    expect(milk.basis.receipts).toBe(5);
  });

  test('an even month count medians the middle pair and rounds up', () => {
    const seeds = [
      receiptOf('2026-03-25', 1000, 'milk'),
      // April: 3333. May: 3555. Median = 3444 -> ceil to $35.00.
      receiptOf('2026-04-10', 3333, 'milk'),
      receiptOf('2026-05-10', 3555, 'milk'),
      receiptOf('2026-06-05', 1000, 'milk'),
    ];
    const result = propose(factsOf(seeds));
    // Built via structure so the row computes without the unlock.
    expect(result.state).toBe('collecting');
    const built = propose(factsOf(seeds), {
      categories: [category({ id: 'c1', nm: 'Groceries' })],
      flows: [],
    });
    const milk = built.update!.newCategories.find(
      (p) => p.dept === 'dairy-eggs',
    )!;
    expect(milk.basis.months).toBe(2);
    expect(milk.amountCents).toBe(3500);
  });

  test('a lineless receipt lands wholesale in Everything else', () => {
    const seeds = [
      ...daily('milk', 6, 1),
      receiptOf('2026-06-10', 2000, null),
      receiptOf('2026-06-11', 2000, null),
      receiptOf('2026-06-12', 2000, null),
      receiptOf('2026-06-14', 2000, null),
    ];
    const result = propose(factsOf(seeds));
    expect(result.state).toBe('ready');
    const other = result.proposals.find((p) => p.dept === 'other')!;
    expect(other.name).toBe('Everything else');
    expect(other.observedTotalCents).toBe(8000);
    expect(other.basis.receipts).toBe(4);
  });

  test('a mixed receipt allocates its PAID total by line weights', () => {
    // Total paid 1000 with equal-weight lines (400 milk / 400 apples):
    // each department receives 500 (tax allocated proportionally).
    const seeds = [
      receiptOf('2026-06-01', 999, 'milk'),
      receiptOf('2026-06-02', 999, 'milk'),
      receiptOf('2026-06-03', 999, 'milk'),
    ];
    nextId += 1;
    const mixed: ReportReceipt = {
      id: `r${nextId}`,
      date: '2026-06-05',
      merchant: 'kroger',
      merchantDisplay: 'Kroger',
      totalCents: 1000,
      cur: 'USD',
    };
    const mixedLines: ReportLine[] = [
      {
        rcptId: mixed.id,
        prod: 'milk',
        name: 'milk',
        qty: 1,
        unit: null,
        unitPriceCents: null,
        totalCents: 400,
        isDiscount: false,
      },
      {
        rcptId: mixed.id,
        prod: 'apples',
        name: 'apples',
        qty: 1,
        unit: null,
        unitPriceCents: null,
        totalCents: 400,
        isDiscount: false,
      },
      {
        // Discounts carry no weight (spend netting happens in the total).
        rcptId: mixed.id,
        prod: null,
        name: 'coupon',
        qty: null,
        unit: null,
        unitPriceCents: null,
        totalCents: -100,
        isDiscount: true,
      },
    ];
    const facts: ReportFacts = {
      receipts: [...seeds.map((s) => s.receipt), mixed],
      lines: [...seeds.flatMap((s) => s.lines), ...mixedLines],
    };
    const built = propose(facts, {
      categories: [category({ id: 'c1', nm: 'Rent' })],
      flows: [],
    });
    const milk = built.update!.newCategories.find(
      (p) => p.dept === 'dairy-eggs',
    )!;
    expect(milk.observedTotalCents).toBe(999 * 3 + 500);
    expect(milk.basis.receipts).toBe(4);
    // Produce got the other 500 but only 1 receipt: not proposable.
    expect(
      built.update!.newCategories.find((p) => p.dept === 'produce'),
    ).toBeUndefined();
  });
});

// --- empty history ----------------------------------------------------------

describe('empty history', () => {
  test('no receipts, no structure: collecting with zero progress', () => {
    const result = propose({ receipts: [], lines: [] });
    expect(result).toEqual({
      state: 'collecting',
      cur: 'USD',
      progress: { receipts: 0, spanDays: 0, proposableDepartments: 0 },
      proposals: [],
      update: null,
    });
  });

  test('no receipts but existing structure: built with an empty diff', () => {
    const result = propose(
      { receipts: [], lines: [] },
      {
        categories: [category({ id: 'c1', nm: 'Rent' })],
        flows: [],
      },
    );
    expect(result.state).toBe('built');
    expect(result.update).toEqual({ newCategories: [], amountRevisions: [] });
  });
});

// --- update mode (D10) ------------------------------------------------------

describe('update mode', () => {
  /** 4 milk receipts, 06-01..06-04: total 10000c -> early amount
   * 10000 * (365/12) / 4 = 76041.67 -> $761.00. */
  const milkSeeds = () => daily('milk', 4, 1, 2500);
  const MILK_AMOUNT = 76100;

  test('built state computes the diff even below the initial unlock', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Rent' })],
      flows: [],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.state).toBe('built');
    expect(result.proposals).toEqual([]);
    expect(result.update!.newCategories.map((p) => p.dept)).toEqual([
      'dairy-eggs',
    ]);
    expect(result.update!.newCategories[0].amountCents).toBe(MILK_AMOUNT);
  });

  test('proposes an upward revision through the matched flow', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          nm: 'Dairy & eggs',
          catId: 'c1',
          schedules: [schedule({ id: 's1' })],
        }),
      ],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.update!.newCategories).toEqual([]);
    expect(result.update!.amountRevisions).toEqual([
      {
        dept: 'dairy-eggs',
        categoryName: 'Dairy & eggs',
        categoryId: 'c1',
        flowId: 'f1',
        flowName: 'Dairy & eggs',
        scheduleId: 's1',
        currentAmountCents: 5000,
        proposedAmountCents: MILK_AMOUNT,
        basis: {
          receipts: 4,
          firstDate: '2026-06-01',
          lastDate: '2026-06-04',
          spanDays: 4,
          method: 'early',
          months: 0,
        },
      },
    ]);
  });

  test('proposes a downward revision when spending dropped', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1', amt: 999900 })],
        }),
      ],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    const revision = result.update!.amountRevisions[0];
    expect(revision.currentAmountCents).toBe(999900);
    expect(revision.proposedAmountCents).toBe(MILK_AMOUNT);
    expect(revision.proposedAmountCents).toBeLessThan(
      revision.currentAmountCents,
    );
  });

  test('proposes nothing when the amount already matches', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1', amt: MILK_AMOUNT })],
        }),
      ],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.update).toEqual({ newCategories: [], amountRevisions: [] });
  });

  test('category name matching is case-insensitive and trimmed', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: '  dairy & EGGS ' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1' })],
        }),
      ],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.update!.newCategories).toEqual([]);
    expect(result.update!.amountRevisions).toHaveLength(1);
    expect(result.update!.amountRevisions[0].categoryName).toBe(
      '  dairy & EGGS ',
    );
  });

  test('a matched expense category with no flows becomes a new-category row', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.update!.newCategories.map((p) => p.dept)).toEqual([
      'dairy-eggs',
    ]);
    expect(result.update!.amountRevisions).toEqual([]);
  });

  test('never touches income or transfer categories with a matching name', () => {
    const structure: ExistingStructure = {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs', typ: 'I' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1' })],
        }),
      ],
    };
    const result = propose(factsOf(milkSeeds()), structure);
    expect(result.update).toEqual({ newCategories: [], amountRevisions: [] });
  });

  test('skips user-shaped structure it cannot revise cleanly', () => {
    const base = () => factsOf(milkSeeds());
    // Two flows in the matched category: ambiguous.
    const twoFlows = propose(base(), {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [flow({ id: 'f1', catId: 'c1' }), flow({ id: 'f2', catId: 'c1' })],
    });
    expect(twoFlows.update).toEqual({ newCategories: [], amountRevisions: [] });
    // A weekly schedule: not a monthly amount.
    const weekly = propose(base(), {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1', weekly: true })],
        }),
      ],
    });
    expect(weekly.update).toEqual({ newCategories: [], amountRevisions: [] });
    // A one-time schedule: nothing monthly to revise.
    const oneTime = propose(base(), {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [schedule({ id: 's1', repeating: false })],
        }),
      ],
    });
    expect(oneTime.update).toEqual({ newCategories: [], amountRevisions: [] });
    // Two schedules on the one flow: ambiguous.
    const twoSchedules = propose(base(), {
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [
        flow({
          id: 'f1',
          catId: 'c1',
          schedules: [
            schedule({ id: 's1' }),
            schedule({ id: 's2', amt: 1000 }),
          ],
        }),
      ],
    });
    expect(twoSchedules.update).toEqual({
      newCategories: [],
      amountRevisions: [],
    });
  });

  test('never revises a non-monthly cadence with a monthly amount', () => {
    const structureWith = (s: ExistingScheduleLite): ExistingStructure => ({
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [flow({ id: 'f1', catId: 'c1', schedules: [s] })],
    });
    // Quarterly (interval_every = 3): $900/quarter must NOT become the
    // monthly-computed $761/quarter.
    const quarterly = propose(
      factsOf(milkSeeds()),
      structureWith(schedule({ id: 's1', amt: 90000, intervalEvery: 3 })),
    );
    expect(quarterly.update).toEqual({
      newCategories: [],
      amountRevisions: [],
    });
    // Annual (interval_every = 12).
    const annual = propose(
      factsOf(milkSeeds()),
      structureWith(schedule({ id: 's1', amt: 360000, intervalEvery: 12 })),
    );
    expect(annual.update).toEqual({ newCategories: [], amountRevisions: [] });
    // Twice a month (dts = [1, 15]): amt is per occurrence, 2x per month.
    const twiceMonthly = propose(
      factsOf(milkSeeds()),
      structureWith(schedule({ id: 's1', monthlyDatesCount: 2 })),
    );
    expect(twiceMonthly.update).toEqual({
      newCategories: [],
      amountRevisions: [],
    });
  });

  test('an explicit every-1 interval or a single monthly date still revises', () => {
    const structureWith = (s: ExistingScheduleLite): ExistingStructure => ({
      categories: [category({ id: 'c1', nm: 'Dairy & eggs' })],
      flows: [flow({ id: 'f1', catId: 'c1', schedules: [s] })],
    });
    // interval_every stored as an explicit 1 is the same plain monthly
    // cadence as NULL: the skip must not over-fire.
    const everyOne = propose(
      factsOf(milkSeeds()),
      structureWith(schedule({ id: 's1', intervalEvery: 1 })),
    );
    expect(everyOne.update!.amountRevisions).toHaveLength(1);
    expect(everyOne.update!.amountRevisions[0].proposedAmountCents).toBe(
      MILK_AMOUNT,
    );
    // One monthly date ("on the 15th") is one occurrence per month.
    const oneDate = propose(
      factsOf(milkSeeds()),
      structureWith(schedule({ id: 's1', monthlyDatesCount: 1 })),
    );
    expect(oneDate.update!.amountRevisions).toHaveLength(1);
  });
});

// --- full calendar months ---------------------------------------------------

describe('fullCalendarMonths', () => {
  test('includes only months entirely inside the window', () => {
    expect(fullCalendarMonths('2026-03-01', '2026-04-30')).toEqual([
      '2026-03',
      '2026-04',
    ]);
    expect(fullCalendarMonths('2026-03-02', '2026-04-30')).toEqual(['2026-04']);
    expect(fullCalendarMonths('2026-03-01', '2026-04-29')).toEqual(['2026-03']);
    expect(fullCalendarMonths('2026-03-05', '2026-03-20')).toEqual([]);
  });

  test('handles February and leap years', () => {
    expect(fullCalendarMonths('2026-02-01', '2026-02-28')).toEqual(['2026-02']);
    // 2024 is a leap year: the 28th does not close February.
    expect(fullCalendarMonths('2024-02-01', '2024-02-28')).toEqual([]);
    expect(fullCalendarMonths('2024-02-01', '2024-02-29')).toEqual(['2024-02']);
  });

  test('crosses a year boundary', () => {
    expect(fullCalendarMonths('2025-12-01', '2026-01-31')).toEqual([
      '2025-12',
      '2026-01',
    ]);
  });
});
