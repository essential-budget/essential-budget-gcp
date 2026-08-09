/**
 * Unit tests for update mode (slice S6; E6 + E9), the successor of the
 * deterministic engine's `diffAgainstStructure`:
 *
 * - cadence reading from schedule shapes (weekly/monthly/quarterly/yearly;
 *   everything else is user-shaped and left alone);
 * - E6 amount revisions from the last periods of the flow's OWN cadence,
 *   per cadence, requiring at least one fully covered period;
 * - E9 obsolete flags only after 2 FULL quiet periods of the flow's own
 *   cadence, measured against the budget's newest receipt (the plan's
 *   pinned pair: a yearly flow is NOT obsolete after 2 quiet months, a
 *   monthly flow IS);
 * - durable-only routing (stored rules + product mappings feed evidence;
 *   unruled merchants contribute nothing).
 */

import { describe, test, expect } from 'bun:test';
import {
  computeSyncUpdate,
  emptySyncUpdate,
  scheduleCadence,
} from '../receipt-budget-update.core';
import { scheduleInputForCadence } from '../receipt-budget-apply.core';
import type {
  ExistingScheduleLite,
  ExistingStructure,
} from '../receipt-budget-structure';
import type { ReportFacts } from '../receipt-reports.compute';
import type { SyncRuleLite } from '../receipt-budget-residue.core';

// --- fixtures ---------------------------------------------------------------

function receipt(
  id: string,
  date: string,
  totalCents: number,
  merchant: string,
): ReportFacts['receipts'][number] {
  return {
    id,
    date,
    merchant,
    merchantDisplay: merchant,
    totalCents,
    cur: 'USD',
  };
}

function line(
  rcptId: string,
  prod: string | null,
  totalCents: number,
): ReportFacts['lines'][number] {
  return {
    rcptId,
    prod,
    name: prod,
    qty: 1,
    unit: null,
    unitPriceCents: null,
    totalCents,
    isDiscount: false,
  };
}

function sched(
  id: string,
  amt: number,
  overrides: Partial<ExistingScheduleLite> = {},
): ExistingScheduleLite {
  return {
    id,
    amt,
    repeating: true,
    weekly: false,
    intervalEvery: null,
    monthlyDatesCount: 1,
    ...overrides,
  };
}

/** One expense category ('Bills') holding every fixture flow. */
function structureWith(
  flows: ExistingStructure['flows'],
  categories: ExistingStructure['categories'] = [
    { id: 'c-bills', nm: 'Bills', typ: 'E', parentId: null },
  ],
): ExistingStructure {
  return { categories, flows };
}

const rule = (key: string, flowId: string): SyncRuleLite => ({
  kind: 'M',
  key,
  flowId,
  source: 'M',
});

const NO_PRODUCTS = new Map<string, string>();

// --- scheduleCadence --------------------------------------------------------

describe('scheduleCadence', () => {
  test('reads the four clean cadences', () => {
    expect(scheduleCadence(sched('s', 100, { weekly: true }))).toBe('weekly');
    expect(scheduleCadence(sched('s', 100))).toBe('monthly');
    expect(scheduleCadence(sched('s', 100, { intervalEvery: 1 }))).toBe(
      'monthly',
    );
    expect(scheduleCadence(sched('s', 100, { intervalEvery: 3 }))).toBe(
      'quarterly',
    );
    expect(scheduleCadence(sched('s', 100, { intervalEvery: 12 }))).toBe(
      'yearly',
    );
    // No monthly dates yet (count 0) is still a plain monthly shape.
    expect(scheduleCadence(sched('s', 100, { monthlyDatesCount: 0 }))).toBe(
      'monthly',
    );
  });

  test('user-shaped structure has no cadence reading', () => {
    // One-time.
    expect(scheduleCadence(sched('s', 100, { repeating: false }))).toBeNull();
    // Bi-weekly (weekly every 2).
    expect(
      scheduleCadence(sched('s', 100, { weekly: true, intervalEvery: 2 })),
    ).toBeNull();
    // Multi-date monthly (amt spends per DATE, not per period).
    expect(
      scheduleCadence(sched('s', 100, { monthlyDatesCount: 2 })),
    ).toBeNull();
    // Semi-annual and other intervals.
    expect(scheduleCadence(sched('s', 100, { intervalEvery: 6 }))).toBeNull();
  });

  test('round-trips the schedules the sync apply creates (S5 coherence)', () => {
    // A flow the sync apply built at a proposed cadence must read back as
    // that SAME cadence, or update mode would silently skip sync-built
    // flows. `scheduleInputForCadence` is the apply's canonical shape.
    for (const cadence of [
      'weekly',
      'monthly',
      'quarterly',
      'yearly',
    ] as const) {
      const input = scheduleInputForCadence(cadence, '2026-08-01', 5000);
      const readBack = sched('s-rt', input.amt, {
        repeating: input.rep === true,
        weekly: input.weekly === true,
        intervalEvery: input.evy ?? null,
        monthlyDatesCount: 'dts' in input ? (input.dts?.length ?? 0) : 0,
      });
      expect(scheduleCadence(readBack)).toBe(cadence);
    }
  });
});

// --- E9: cadence-aware obsolete ---------------------------------------------

describe('computeSyncUpdate - obsolete (E9)', () => {
  /** Newest budget receipt 2026-08-08 (an unrelated ruled merchant keeps the
   * budget's recency anchor alive); the judged flow's evidence stops at
   * 2026-06-01 - two quiet calendar months. */
  const quietTwoMonthsFacts: ReportFacts = {
    receipts: [
      receipt('r-live', '2026-08-08', 5000, 'FRESHMART'),
      receipt('r-old2', '2026-06-01', 6000, 'GYM'),
      receipt('r-old1', '2026-05-01', 6000, 'GYM'),
      receipt('r-old0', '2026-04-01', 6000, 'GYM'),
    ],
    lines: [],
  };
  const rules = [rule('FRESHMART', 'f-groc'), rule('GYM', 'f-gym')];
  const grocFlow: ExistingStructure['flows'][number] = {
    id: 'f-groc',
    nm: 'Groceries',
    catId: 'c-bills',
    schedules: [sched('s-groc', 20000)],
  };

  test('monthly flow IS obsolete after 2 quiet months (the plan case)', () => {
    const structure = structureWith([
      grocFlow,
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 6000)],
      },
    ]);
    const update = computeSyncUpdate(
      quietTwoMonthsFacts,
      structure,
      rules,
      NO_PRODUCTS,
    );
    expect(update.obsoleteFlows).toEqual([
      {
        flowId: 'f-gym',
        flowName: 'Gym',
        categoryId: 'c-bills',
        categoryName: 'Bills',
        scheduleId: 's-gym',
        cadence: 'monthly',
        currentAmountCents: 6000,
        lastReceiptDate: '2026-06-01',
        quietPeriods: 2,
      },
    ]);
    // Stale evidence must not also drive a revision.
    expect(
      update.amountRevisions.find((r) => r.flowId === 'f-gym'),
    ).toBeUndefined();
  });

  test('yearly flow is NOT obsolete after 2 quiet months (the plan case)', () => {
    const structure = structureWith([
      grocFlow,
      {
        id: 'f-gym',
        nm: 'Gym Annual',
        catId: 'c-bills',
        schedules: [sched('s-gym', 6000, { intervalEvery: 12 })],
      },
    ]);
    const update = computeSyncUpdate(
      quietTwoMonthsFacts,
      structure,
      rules,
      NO_PRODUCTS,
    );
    expect(update.obsoleteFlows).toEqual([]);
  });

  test('weekly flow IS obsolete after 2 quiet weeks', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r-live', '2026-08-08', 5000, 'FRESHMART'),
        receipt('r-c1', '2026-07-20', 500, 'COFFEE'),
      ],
      lines: [],
    };
    const structure = structureWith([
      grocFlow,
      {
        id: 'f-cof',
        nm: 'Coffee',
        catId: 'c-bills',
        schedules: [sched('s-cof', 500, { weekly: true })],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('FRESHMART', 'f-groc'), rule('COFFEE', 'f-cof')],
      NO_PRODUCTS,
    );
    expect(update.obsoleteFlows.map((f) => f.flowId)).toEqual(['f-cof']);
    expect(update.obsoleteFlows[0].quietPeriods).toBe(2);
  });

  test('exactly ON the two-period boundary is not yet obsolete', () => {
    // Newest receipt 2026-08-08; monthly evidence at exactly 2026-06-08.
    const facts: ReportFacts = {
      receipts: [
        receipt('r-live', '2026-08-08', 5000, 'FRESHMART'),
        receipt('r-g', '2026-06-08', 6000, 'GYM'),
      ],
      lines: [],
    };
    const structure = structureWith([
      grocFlow,
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 6000)],
      },
    ]);
    const update = computeSyncUpdate(facts, structure, rules, NO_PRODUCTS);
    expect(update.obsoleteFlows).toEqual([]);
  });

  test('quiet periods are counted against the newest RECEIPT, never the clock, and capped for display', () => {
    // The budget's newest receipt is itself old: a user who stopped
    // scanning altogether. The gym evidence is only one month older than
    // the newest receipt -> nothing is obsolete, no matter today's date.
    const stoppedScanning: ReportFacts = {
      receipts: [
        receipt('r-live', '2020-03-01', 5000, 'FRESHMART'),
        receipt('r-g', '2020-02-01', 6000, 'GYM'),
      ],
      lines: [],
    };
    const structure = structureWith([
      grocFlow,
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 6000)],
      },
    ]);
    expect(
      computeSyncUpdate(stoppedScanning, structure, rules, NO_PRODUCTS)
        .obsoleteFlows,
    ).toEqual([]);

    // A weekly flow quiet for years reports the capped count, still obsolete.
    const longQuiet: ReportFacts = {
      receipts: [
        receipt('r-live', '2026-08-08', 5000, 'FRESHMART'),
        receipt('r-c', '2022-01-05', 500, 'COFFEE'),
      ],
      lines: [],
    };
    const weekly = structureWith([
      grocFlow,
      {
        id: 'f-cof',
        nm: 'Coffee',
        catId: 'c-bills',
        schedules: [sched('s-cof', 500, { weekly: true })],
      },
    ]);
    const update = computeSyncUpdate(
      longQuiet,
      weekly,
      [rule('FRESHMART', 'f-groc'), rule('COFFEE', 'f-cof')],
      NO_PRODUCTS,
    );
    expect(update.obsoleteFlows[0]?.quietPeriods).toBe(99);
  });
});

// --- E6: amount revisions per cadence ---------------------------------------

describe('computeSyncUpdate - amount revisions (E6)', () => {
  test('monthly: average of the fully covered trailing months', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-01', 6000, 'GYM'),
        receipt('r2', '2026-07-01', 6000, 'GYM'),
        receipt('r3', '2026-06-01', 6000, 'GYM'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 5000)],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('GYM', 'f-gym')],
      NO_PRODUCTS,
    );
    // Anchor 08-01; periods (07-01, 08-01] and (06-01, 07-01] are fully
    // covered (earliest observed 06-01); the 06-01 receipt sits in the
    // uncovered third period. avg(6000, 6000) = 6000 vs the standing 5000.
    expect(update.amountRevisions).toEqual([
      {
        flowId: 'f-gym',
        flowName: 'Gym',
        categoryId: 'c-bills',
        categoryName: 'Bills',
        scheduleId: 's-gym',
        cadence: 'monthly',
        currentAmountCents: 5000,
        proposedAmountCents: 6000,
        basis: {
          receipts: 3,
          firstDate: '2026-06-01',
          lastDate: '2026-08-01',
          coveredPeriods: 2,
          periodTotalsCents: [6000, 6000],
          observedTotalCents: 18000,
        },
      },
    ]);
    expect(update.obsoleteFlows).toEqual([]);
  });

  test('weekly: average of the covered trailing weeks', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r0', '2026-07-10', 4000, 'FRESHMART'),
        receipt('r1', '2026-08-08', 1000, 'COFFEE'),
        receipt('r2', '2026-08-01', 2000, 'COFFEE'),
        receipt('r3', '2026-07-25', 3000, 'COFFEE'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-cof',
        nm: 'Coffee',
        catId: 'c-bills',
        schedules: [sched('s-cof', 2500, { weekly: true })],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('COFFEE', 'f-cof')],
      NO_PRODUCTS,
    );
    // Anchor 08-08; three fully covered weeks (earliest observed 07-10):
    // avg(1000, 2000, 3000) = 2000 vs the standing 2500.
    expect(update.amountRevisions.map((r) => r.proposedAmountCents)).toEqual([
      2000,
    ]);
    expect(update.amountRevisions[0].cadence).toBe('weekly');
    expect(update.amountRevisions[0].basis.coveredPeriods).toBe(3);
  });

  test('quarterly: average of the covered trailing quarters', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r0', '2025-12-15', 100, 'FRESHMART'),
        receipt('r1', '2026-07-01', 31000, 'WATER'),
        receipt('r2', '2026-04-01', 29000, 'WATER'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-water',
        nm: 'Water',
        catId: 'c-bills',
        schedules: [sched('s-water', 25000, { intervalEvery: 3 })],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('WATER', 'f-water')],
      NO_PRODUCTS,
    );
    // Anchor 07-01; quarters (04-01, 07-01] and (01-01, 04-01] are covered
    // (earliest observed 2025-12-15): avg(31000, 29000) = 30000.
    expect(update.amountRevisions.map((r) => r.proposedAmountCents)).toEqual([
      30000,
    ]);
    expect(update.amountRevisions[0].cadence).toBe('quarterly');
  });

  test('yearly: average of the covered trailing years', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r0', '2024-01-10', 100, 'FRESHMART'),
        receipt('r1', '2026-01-15', 120000, 'INSURE'),
        receipt('r2', '2025-01-15', 110000, 'INSURE'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-ins',
        nm: 'Insurance',
        catId: 'c-bills',
        schedules: [sched('s-ins', 100000, { intervalEvery: 12 })],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('INSURE', 'f-ins')],
      NO_PRODUCTS,
    );
    // Anchor 2026-01-15; the two trailing years are covered (earliest
    // observed 2024-01-10): avg(120000, 110000) = 115000.
    expect(update.amountRevisions.map((r) => r.proposedAmountCents)).toEqual([
      115000,
    ]);
    expect(update.amountRevisions[0].cadence).toBe('yearly');
  });

  test('a bill with identical periods proposes nothing (average IS the billed amount)', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-01', 6000, 'GYM'),
        receipt('r2', '2026-07-01', 6000, 'GYM'),
        receipt('r3', '2026-06-01', 6000, 'GYM'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 6000)],
      },
    ]);
    expect(
      computeSyncUpdate(facts, structure, [rule('GYM', 'f-gym')], NO_PRODUCTS),
    ).toEqual(emptySyncUpdate());
  });

  test('a partial period never revises: the standing amount wins (no covered period)', () => {
    // A single receipt two days into the budget's history: under the
    // retired engine's daily-rate scaling this fabricated a huge number.
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-08', 9000, 'GYM'),
        receipt('r0', '2026-08-06', 100, 'FRESHMART'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 5000)],
      },
    ]);
    expect(
      computeSyncUpdate(facts, structure, [rule('GYM', 'f-gym')], NO_PRODUCTS),
    ).toEqual(emptySyncUpdate());
  });
});

// --- scope: what update mode must leave alone -------------------------------

describe('computeSyncUpdate - scope and determinism', () => {
  const monthlyGymFacts: ReportFacts = {
    receipts: [
      receipt('r1', '2026-08-01', 6000, 'GYM'),
      receipt('r2', '2026-07-01', 6000, 'GYM'),
      receipt('r3', '2026-06-01', 6000, 'GYM'),
    ],
    lines: [],
  };

  test('no receipts at all: the empty diff (no recency anchor)', () => {
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 5000)],
      },
    ]);
    expect(
      computeSyncUpdate(
        { receipts: [], lines: [] },
        structure,
        [rule('GYM', 'f-gym')],
        NO_PRODUCTS,
      ),
    ).toEqual(emptySyncUpdate());
  });

  test('a flow the receipts never fed is not ours to judge', () => {
    const structure = structureWith([
      {
        id: 'f-rent',
        nm: 'Rent',
        catId: 'c-bills',
        schedules: [sched('s-rent', 150000)],
      },
    ]);
    // No rule routes GYM anywhere: the flow has no evidence.
    expect(
      computeSyncUpdate(monthlyGymFacts, structure, [], NO_PRODUCTS),
    ).toEqual(emptySyncUpdate());
  });

  test('income/transfer flows and multi-schedule flows are left alone', () => {
    const facts: ReportFacts = {
      receipts: [
        ...monthlyGymFacts.receipts,
        receipt('rp1', '2026-08-01', 100000, 'PAYCO'),
        receipt('rp2', '2026-07-01', 100000, 'PAYCO'),
      ],
      lines: [],
    };
    const structure: ExistingStructure = {
      categories: [
        { id: 'c-bills', nm: 'Bills', typ: 'E', parentId: null },
        { id: 'c-inc', nm: 'Income', typ: 'I', parentId: null },
      ],
      flows: [
        {
          id: 'f-inc',
          nm: 'Paycheck',
          catId: 'c-inc',
          schedules: [sched('s-inc', 100)],
        },
        {
          id: 'f-two',
          nm: 'Two Schedules',
          catId: 'c-bills',
          schedules: [sched('s-a', 100), sched('s-b', 200)],
        },
      ],
    };
    // Both flows HAVE routed evidence; both are still out of bounds (income
    // structure, and a multi-schedule flow the reader must not guess at).
    expect(
      computeSyncUpdate(
        facts,
        structure,
        [rule('PAYCO', 'f-inc'), rule('GYM', 'f-two')],
        NO_PRODUCTS,
      ),
    ).toEqual(emptySyncUpdate());
  });

  test('a schedule with no clean cadence reading is left alone', () => {
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 5000, { weekly: true, intervalEvery: 2 })],
      },
    ]);
    expect(
      computeSyncUpdate(
        monthlyGymFacts,
        structure,
        [rule('GYM', 'f-gym')],
        NO_PRODUCTS,
      ),
    ).toEqual(emptySyncUpdate());
  });

  test('product mappings feed evidence too (durable routing, line-level)', () => {
    // Diapers at an unruled supermarket: the product mapping pulls the line
    // into the Kids flow even though the merchant routes nowhere.
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-01', 4000, 'MEGAMART'),
        receipt('r2', '2026-07-01', 4000, 'MEGAMART'),
      ],
      lines: [line('r1', 'diapers', 4000), line('r2', 'diapers', 4000)],
    };
    const structure = structureWith([
      {
        id: 'f-kids',
        nm: 'Kids',
        catId: 'c-bills',
        schedules: [sched('s-kids', 2000)],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [],
      new Map([['diapers', 'f-kids']]),
    );
    // Anchor 08-01, one covered month (07-01, 08-01] holding 4000.
    expect(update.amountRevisions.map((r) => r.proposedAmountCents)).toEqual([
      4000,
    ]);
  });

  test('output order is by flow name, regardless of input row order', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-01', 6000, 'GYM'),
        receipt('r2', '2026-07-01', 6000, 'GYM'),
        receipt('r3', '2026-08-01', 9000, 'AQUARIUM'),
        receipt('r4', '2026-07-01', 9000, 'AQUARIUM'),
      ],
      lines: [],
    };
    const structure = structureWith([
      {
        id: 'f-gym',
        nm: 'Gym',
        catId: 'c-bills',
        schedules: [sched('s-gym', 5000)],
      },
      {
        id: 'f-aq',
        nm: 'Aquarium',
        catId: 'c-bills',
        schedules: [sched('s-aq', 5000)],
      },
    ]);
    const update = computeSyncUpdate(
      facts,
      structure,
      [rule('GYM', 'f-gym'), rule('AQUARIUM', 'f-aq')],
      NO_PRODUCTS,
    );
    expect(update.amountRevisions.map((r) => r.flowName)).toEqual([
      'Aquarium',
      'Gym',
    ]);
  });
});
