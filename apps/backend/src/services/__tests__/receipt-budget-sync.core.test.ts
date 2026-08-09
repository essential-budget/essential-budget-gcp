/**
 * Unit tests for the Sync proposal job's pure logic (slice S4):
 * deterministic build-input composition (prompt numbering + cache-key
 * order), evidence allocation across routing targets, cadence period math,
 * and the E6 amount engine (last-3-periods, fixed vs variable, no
 * short-span scaling).
 */

import { describe, test, expect } from 'bun:test';
import {
  composeBuildInput,
  composeRoutingView,
  computeFlowEvidence,
  computeSyncAmount,
  minusMonthsClamped,
  stepBackPeriods,
  ceilToDollar,
  assembleReceiptSyncProposal,
  emptyReceiptSyncProposal,
  type FlowEvidenceEntry,
} from '../receipt-budget-sync.core';
import { hashReceiptBudgetBuildInput } from '../receipt-budget-residue.core';
import type { ExistingStructure } from '../receipt-budget-structure';
import type { ReportFacts } from '../receipt-reports.compute';
import type { ValidatedReceiptBudgetBuild } from '../receipt-budget-build.core';
import type { ResidueComputation } from '../receipt-budget-residue.core';

// --- fixtures ---------------------------------------------------------------

const emptyResidue: ResidueComputation = { merchants: [], products: [] };

function structureWith(
  categories: ExistingStructure['categories'],
  flows: ExistingStructure['flows'] = [],
): ExistingStructure {
  return { categories, flows };
}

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
    merchantDisplay: merchant,
    totalCents,
    cur: 'USD',
  };
}

function line(
  rcptId: string,
  prod: string | null,
  totalCents: number,
  isDiscount = false,
): ReportFacts['lines'][number] {
  return {
    rcptId,
    prod,
    name: prod,
    qty: 1,
    unit: null,
    unitPriceCents: null,
    totalCents,
    isDiscount,
  };
}

// --- composeBuildInput ------------------------------------------------------

describe('composeBuildInput', () => {
  const cats: ExistingStructure['categories'] = [
    { id: 'c-utils', nm: 'Utilities', typ: 'E', parentId: null },
    { id: 'c-electric', nm: 'Electric', typ: 'E', parentId: 'c-utils' },
    { id: 'c-food', nm: 'Food', typ: 'E', parentId: null },
    { id: 'c-water', nm: 'Water', typ: 'E', parentId: 'c-utils' },
    { id: 'c-income', nm: 'Income', typ: 'I', parentId: null },
  ];
  const flows: ExistingStructure['flows'] = [
    { id: 'f-rent', nm: 'Rent', catId: 'c-food', schedules: [] },
    { id: 'f-pay', nm: 'Paycheck', catId: 'c-income', schedules: [] },
  ];

  test('orders parents-first, children under their parent, alphabetical', () => {
    const input = composeBuildInput(structureWith(cats, flows), emptyResidue);
    expect(input.categories.map((c) => c.nm)).toEqual([
      'Food',
      'Income',
      'Utilities',
      'Electric',
      'Water',
    ]);
    expect(input.categories.map((c) => c.parentId)).toEqual([
      null,
      null,
      null,
      'c-utils',
      'c-utils',
    ]);
  });

  test('lists only expense flows (the only legal routing targets)', () => {
    const input = composeBuildInput(structureWith(cats, flows), emptyResidue);
    expect(input.flows).toEqual([
      { id: 'f-rent', nm: 'Rent', categoryNm: 'Food', typ: 'E' },
    ]);
  });

  test('order (and therefore the cache hash) ignores database row order', () => {
    const shuffled = [...cats].reverse();
    const a = composeBuildInput(structureWith(cats, flows), emptyResidue);
    const b = composeBuildInput(structureWith(shuffled, flows), emptyResidue);
    expect(b).toEqual(a);
    expect(hashReceiptBudgetBuildInput(b)).toBe(hashReceiptBudgetBuildInput(a));
  });

  test('an orphaned subcategory still appears (deterministically, last)', () => {
    const orphan = structureWith([
      ...cats,
      { id: 'c-orphan', nm: 'Lost', typ: 'E', parentId: 'c-gone' },
    ]);
    const input = composeBuildInput(orphan, emptyResidue);
    expect(input.categories.at(-1)).toEqual({
      id: 'c-orphan',
      nm: 'Lost',
      parentId: 'c-gone',
      typ: 'E',
    });
  });
});

// --- composeRoutingView -----------------------------------------------------

describe('composeRoutingView', () => {
  test('stored routings, mappings, and build rules compose; skips route nothing', () => {
    const view = composeRoutingView(
      [
        { kind: 'M', key: 'KROGER', flowId: 'f-groc', source: 'M' },
        { kind: 'M', key: 'IKEA', flowId: null, source: 'M' }, // skip
        { kind: 'P', key: 'sofa', flowId: null, source: 'A' }, // skip
      ],
      new Map([['milk', 'f-dairy']]),
      {
        newCategories: [],
        flows: [],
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
            newFlowIndex: null, // build skip verdict
          },
          {
            kind: 'product',
            key: 'bread',
            existingFlowId: 'f-groc',
            newFlowIndex: null,
          },
        ],
      },
    );
    expect(view.merchantTargets.get('KROGER')).toBe('existing:f-groc');
    expect(view.merchantTargets.get('FRESHMART')).toBe('new:1');
    expect(view.merchantTargets.has('IKEA')).toBe(false);
    expect(view.merchantTargets.has('ONEOFF')).toBe(false);
    expect(view.productTargets.get('milk')).toBe('existing:f-dairy');
    expect(view.productTargets.get('bread')).toBe('existing:f-groc');
    expect(view.productTargets.has('sofa')).toBe(false);
  });
});

// --- computeFlowEvidence ----------------------------------------------------

describe('computeFlowEvidence', () => {
  test('allocates the PAID total by line weights; product routes override the merchant', () => {
    // $11.00 paid, lines weigh 300 (milk) + 700 (bread): tax spreads
    // proportionally (330/770), milk pulled to its own product target.
    const facts: ReportFacts = {
      receipts: [receipt('r1', '2026-08-01', 1100)],
      lines: [line('r1', 'milk', 300), line('r1', 'bread', 700)],
    };
    const evidence = computeFlowEvidence(facts, {
      merchantTargets: new Map([['FRESHMART', 'new:1']]),
      productTargets: new Map([['milk', 'existing:f-dairy']]),
    });
    expect(evidence.get('existing:f-dairy')).toEqual([
      {
        rcptId: 'r1',
        date: '2026-08-01',
        cents: 330,
        lines: [{ nm: 'milk', prod: 'milk', cents: 300 }],
      },
    ]);
    expect(evidence.get('new:1')).toEqual([
      {
        rcptId: 'r1',
        date: '2026-08-01',
        cents: 770,
        lines: [{ nm: 'bread', prod: 'bread', cents: 700 }],
      },
    ]);
  });

  test('a lineless receipt lands wholesale on its merchant; unrouted is dropped', () => {
    const facts: ReportFacts = {
      receipts: [
        receipt('r1', '2026-08-01', 2500),
        receipt('r2', '2026-08-02', 999, 'MYSTERY'),
      ],
      lines: [],
    };
    const evidence = computeFlowEvidence(facts, {
      merchantTargets: new Map([['FRESHMART', 'new:1']]),
      productTargets: new Map(),
    });
    expect(evidence.get('new:1')).toEqual([
      { rcptId: 'r1', date: '2026-08-01', cents: 2500, lines: [] },
    ]);
    expect(evidence.size).toBe(1);
  });

  test('discount lines carry no weight and unrouted lines drop their share', () => {
    const facts: ReportFacts = {
      receipts: [receipt('r1', '2026-08-01', 1000)],
      lines: [
        line('r1', 'milk', 600),
        line('r1', 'unknown-thing', 400),
        line('r1', 'milk', 200, true), // discount: excluded from weights
      ],
    };
    const evidence = computeFlowEvidence(facts, {
      merchantTargets: new Map(),
      productTargets: new Map([['milk', 'existing:f-dairy']]),
    });
    // milk weighs 600 of 1000 -> 600 cents of the paid total; the unrouted
    // line's 400-cent share evaporates (never mis-attributed).
    expect(evidence.get('existing:f-dairy')).toEqual([
      {
        rcptId: 'r1',
        date: '2026-08-01',
        cents: 600,
        lines: [{ nm: 'milk', prod: 'milk', cents: 600 }],
      },
    ]);
    expect(evidence.size).toBe(1);
  });
});

// --- period math ------------------------------------------------------------

describe('cadence period math', () => {
  test('minusMonthsClamped clamps to the target month length', () => {
    expect(minusMonthsClamped('2026-05-31', 1)).toBe('2026-04-30');
    expect(minusMonthsClamped('2026-03-31', 1)).toBe('2026-02-28');
    expect(minusMonthsClamped('2024-03-31', 1)).toBe('2024-02-29'); // leap
    expect(minusMonthsClamped('2026-01-15', 12)).toBe('2025-01-15');
    expect(minusMonthsClamped('2026-01-31', 2)).toBe('2025-11-30');
  });

  test('stepBackPeriods per cadence', () => {
    expect(stepBackPeriods('2026-08-01', 'weekly', 1)).toBe('2026-07-25');
    expect(stepBackPeriods('2026-08-01', 'weekly', 3)).toBe('2026-07-11');
    expect(stepBackPeriods('2026-08-01', 'monthly', 1)).toBe('2026-07-01');
    expect(stepBackPeriods('2026-08-01', 'quarterly', 1)).toBe('2026-05-01');
    expect(stepBackPeriods('2026-08-01', 'yearly', 1)).toBe('2025-08-01');
    expect(stepBackPeriods('2026-08-01', 'yearly', 3)).toBe('2023-08-01');
    expect(stepBackPeriods('2026-08-01', 'monthly', 0)).toBe('2026-08-01');
  });

  test('ceilToDollar rounds cents up to whole dollars', () => {
    expect(ceilToDollar(3500)).toBe(3500);
    expect(ceilToDollar(3501)).toBe(3600);
    expect(ceilToDollar(0)).toBe(0);
    expect(ceilToDollar(1)).toBe(100);
  });
});

// --- computeSyncAmount (E6) -------------------------------------------------

function entries(
  rows: Array<[string, number]>,
  idPrefix = 'r',
): FlowEvidenceEntry[] {
  return rows.map(([date, cents], i) => ({
    rcptId: `${idPrefix}${i}`,
    date,
    cents,
    lines: [],
  }));
}

describe('computeSyncAmount (E6: last 3 periods of the flow cadence)', () => {
  test('variable: average over 3 covered monthly periods, zeros included', () => {
    // Anchor 2026-08-01; P1 = 5000, P2 = 0 (a zero month counts), P3 = 3100.
    // Earliest observed 2026-04-15 covers all three periods.
    const result = computeSyncAmount(
      'monthly',
      'variable',
      entries([
        ['2026-08-01', 2000],
        ['2026-07-10', 3000],
        ['2026-05-20', 3100],
      ]),
      '2026-04-15',
    );
    // avg(5000, 0, 3100) = 2700 -> $27.
    expect(result.amountCents).toBe(2700);
    expect(result.basis).toEqual({
      receipts: 3,
      firstDate: '2026-05-20',
      lastDate: '2026-08-01',
      coveredPeriods: 3,
      periodTotalsCents: [5000, 0, 3100],
      observedTotalCents: 8100,
    });
  });

  test('variable: only fully covered periods average (partial history)', () => {
    // Earliest 2026-05-05: period 3 (2026-05-01..2026-06-01] starts before
    // it -> only 2 covered periods; the older receipt is disclosed but not
    // averaged.
    const result = computeSyncAmount(
      'monthly',
      'variable',
      entries([
        ['2026-08-01', 4000],
        ['2026-07-10', 1000],
        ['2026-06-20', 2000],
        ['2026-05-05', 3000],
      ]),
      '2026-05-05',
    );
    // avg(5000, 2000) = 3500.
    expect(result.amountCents).toBe(3500);
    expect(result.basis.coveredPeriods).toBe(2);
    expect(result.basis.periodTotalsCents).toEqual([5000, 2000]);
    expect(result.basis.observedTotalCents).toBe(10000);
  });

  test('fixed: the newest period is the billed number, never an average', () => {
    // A price hike: 165000 last month after two months of 150000.
    const result = computeSyncAmount(
      'monthly',
      'fixed',
      entries([
        ['2026-08-01', 165000],
        ['2026-07-01', 150000],
        ['2026-06-01', 150000],
      ]),
      '2026-04-15',
    );
    expect(result.amountCents).toBe(165000);
    expect(result.basis.coveredPeriods).toBe(3);
  });

  test('short span is NEVER scaled up (the 30x class E6 retires)', () => {
    // One receipt, 3 days of history: a daily-rate engine would multiply
    // this by ~30. E6 keeps the observed spend as-is.
    const result = computeSyncAmount(
      'monthly',
      'variable',
      entries([['2026-08-01', 4200]]),
      '2026-07-30',
    );
    expect(result.amountCents).toBe(4200);
    expect(result.basis.coveredPeriods).toBe(0);
    expect(result.basis.periodTotalsCents).toEqual([4200]);
  });

  test('yearly cadence with 3 years of history covers 3 periods', () => {
    const result = computeSyncAmount(
      'yearly',
      'variable',
      entries([
        ['2026-06-01', 90000],
        ['2025-06-02', 80000],
        ['2024-06-03', 70000],
      ]),
      '2023-06-01',
    );
    // avg(90000, 80000, 70000) = 80000.
    expect(result.amountCents).toBe(80000);
    expect(result.basis.coveredPeriods).toBe(3);
  });

  test('weekly cadence buckets by 7-day windows from the newest evidence', () => {
    const result = computeSyncAmount(
      'weekly',
      'variable',
      entries([
        ['2026-08-01', 3000], // P1 (2026-07-25, 2026-08-01]
        ['2026-07-27', 1000], // P1
        ['2026-07-20', 2000], // P2 (2026-07-18, 2026-07-25]
        ['2026-07-12', 6000], // P3 (2026-07-11, 2026-07-18]
      ]),
      '2026-07-01',
    );
    // avg(4000, 2000, 6000) = 4000.
    expect(result.amountCents).toBe(4000);
    expect(result.basis.periodTotalsCents).toEqual([4000, 2000, 6000]);
  });

  test('amounts round UP to the next whole dollar', () => {
    const result = computeSyncAmount(
      'monthly',
      'variable',
      entries([
        ['2026-08-01', 1001],
        ['2026-07-01', 1000],
      ]),
      '2026-06-01',
    );
    // avg(1001, 1000) = 1000.5 -> ceil -> $11.
    expect(result.amountCents).toBe(1100);
  });

  test('no evidence: zero amount, empty basis', () => {
    expect(computeSyncAmount('monthly', 'variable', [], '2026-01-01')).toEqual({
      amountCents: 0,
      basis: {
        receipts: 0,
        firstDate: null,
        lastDate: null,
        coveredPeriods: 0,
        periodTotalsCents: [],
        observedTotalCents: 0,
      },
    });
  });
});

// --- proposal assembly ------------------------------------------------------

describe('assembleReceiptSyncProposal', () => {
  const facts: ReportFacts = {
    receipts: [
      receipt('r1', '2026-08-01', 4000),
      receipt('r2', '2026-07-10', 1000),
      receipt('r3', '2026-06-20', 2000),
      receipt('r4', '2026-05-05', 3000),
      // A covered merchant routed by a stored rule: its spend must feed the
      // EXISTING flow's bucket, never the new flow's amount.
      receipt('r5', '2026-08-01', 99900, 'KROGER'),
    ],
    lines: [],
  };
  const residue: ResidueComputation = {
    merchants: [
      {
        merchant: 'FRESHMART',
        nm: 'Fresh Mart',
        receiptCount: 4,
        firstDate: '2026-05-05',
        lastDate: '2026-08-01',
        typicalGapDays: 30,
        totalCents: 10000,
        sampleProducts: [],
      },
    ],
    products: [],
  };
  const build: ValidatedReceiptBudgetBuild = {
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
    ],
  };

  /** Update-mode diff pass-through fixture (computed by the caller, S6). */
  const updateDiff = {
    amountRevisions: [
      {
        flowId: 'f-groc',
        flowName: 'Groceries',
        categoryId: 'c-food',
        categoryName: 'Food',
        scheduleId: 's-groc',
        cadence: 'monthly' as const,
        currentAmountCents: 50000,
        proposedAmountCents: 60000,
        basis: {
          receipts: 1,
          firstDate: '2026-08-01',
          lastDate: '2026-08-01',
          coveredPeriods: 1,
          periodTotalsCents: [99900],
          observedTotalCents: 99900,
        },
      },
    ],
    obsoleteFlows: [],
  };

  test('resolves refs, computes E6 amounts, and names rules from the residue', () => {
    // The S7 history preview is INJECTED (a closure over the apply's grid in
    // production); the fake records its inputs so the test pins that each
    // flow's OWN cadence and evidence dates reach it.
    const previewCalls: Array<{ cadence: string; dates: string[] }> = [];
    const preview = (cadence: string, dates: readonly string[]) => {
      previewCalls.push({ cadence, dates: [...dates] });
      return { backdatedEvents: 2, resolvedPeriods: 1 };
    };
    const proposal = assembleReceiptSyncProposal(
      facts,
      'USD',
      build,
      [{ kind: 'M', key: 'KROGER', flowId: 'f-groc', source: 'M' }],
      new Map(),
      residue,
      'hash123',
      'gemini-3.1-pro-preview',
      updateDiff,
      preview as Parameters<typeof assembleReceiptSyncProposal>[9],
    );
    expect(proposal.residueHash).toBe('hash123');
    expect(proposal.model).toBe('gemini-3.1-pro-preview');
    expect(proposal.newCategories).toEqual([
      { ref: 1, name: 'Groceries', parentCategoryId: null, parentRef: null },
    ]);
    expect(proposal.flows).toHaveLength(1);
    const flow = proposal.flows[0];
    expect(flow.ref).toBe(1);
    expect(flow.newCategoryRef).toBe(1);
    expect(flow.cadence).toBe('monthly');
    // Same evidence as the partial-history amount test: avg(5000, 2000);
    // KROGER's 99900 stays out (stored rule routes it to the existing flow).
    expect(flow.amountCents).toBe(3500);
    expect(flow.basis.coveredPeriods).toBe(2);
    // The preview fn's verdict lands on the flow, computed from the flow's
    // own cadence and its routed evidence dates (KROGER's receipt routed to
    // the existing flow, so it must NOT appear here).
    expect(flow.history).toEqual({ backdatedEvents: 2, resolvedPeriods: 1 });
    expect(previewCalls).toHaveLength(1);
    expect(previewCalls[0].cadence).toBe('monthly');
    expect([...previewCalls[0].dates].sort()).toEqual([
      '2026-05-05',
      '2026-06-20',
      '2026-07-10',
      '2026-08-01',
    ]);
    expect(proposal.rules).toEqual([
      {
        kind: 'merchant',
        key: 'FRESHMART',
        name: 'Fresh Mart',
        existingFlowId: null,
        newFlowRef: 1,
      },
    ]);
    // The update diff (S6) travels with the proposal untouched.
    expect(proposal.update).toEqual(updateDiff);
  });

  test('skip rules survive assembly (they are durable verdicts too)', () => {
    const withSkip: ValidatedReceiptBudgetBuild = {
      newCategories: [],
      flows: [],
      rules: [
        {
          kind: 'merchant',
          key: 'IKEA',
          existingFlowId: null,
          newFlowIndex: null,
        },
      ],
    };
    const proposal = assembleReceiptSyncProposal(
      { receipts: [], lines: [] },
      'USD',
      withSkip,
      [],
      new Map(),
      emptyResidue,
      'h',
      'm',
      { amountRevisions: [], obsoleteFlows: [] },
      () => ({ backdatedEvents: 0, resolvedPeriods: 0 }),
    );
    expect(proposal.rules).toEqual([
      {
        kind: 'merchant',
        key: 'IKEA',
        name: 'IKEA',
        existingFlowId: null,
        newFlowRef: null,
      },
    ]);
  });

  test('emptyReceiptSyncProposal is the caught-up shape (update mode still rides along)', () => {
    expect(emptyReceiptSyncProposal('USD', 'h1', updateDiff)).toEqual({
      residueHash: 'h1',
      model: null,
      cur: 'USD',
      newCategories: [],
      flows: [],
      rules: [],
      update: updateDiff,
    });
  });
});
