/**
 * Build stub (E2E_STUB_BUILD, slice S7; canonical placement added in S9 for
 * plan decision E11): the stubbed Sync model response must be deterministic,
 * valid against the REAL strict validator for any build input, and place its
 * flows on REAL canonical chart nodes - an e2e run exercises the exact
 * validation/caching path production uses, and its screens are what the
 * published documentation screenshots depict.
 */

import { describe, it, expect, afterEach } from 'bun:test';
import { CANONICAL_CATEGORY_TREE } from '@my-eb-app/shared';
import {
  isBuildStubEnabled,
  stubCadenceForGap,
  stubPlacementForMerchant,
  stubReceiptBudgetBuildContent,
  STUB_FALLBACK_PLACEMENT,
  STUB_MERCHANT_PLACEMENTS,
} from '../receipt-budget-build.stub';
import {
  validateReceiptBudgetBuildResponse,
  type ReceiptBudgetBuildInput,
} from '../receipt-budget-build.core';

afterEach(() => {
  delete process.env.E2E_STUB_BUILD;
});

const merchant = (
  key: string,
  nm: string,
  typicalGapDays: number | null,
): ReceiptBudgetBuildInput['merchants'][number] => ({
  merchant: key,
  nm,
  receiptCount: 3,
  firstDate: '2026-06-01',
  lastDate: '2026-08-01',
  typicalGapDays,
  totalCents: 12000,
  sampleProducts: [],
});

const product = (
  key: string,
  nm: string,
): ReceiptBudgetBuildInput['products'][number] => ({
  product: key,
  nm,
  occurrenceCount: 2,
  firstDate: '2026-06-01',
  lastDate: '2026-08-01',
  typicalGapDays: 30,
  totalCents: 6000,
  seenAt: ['Fresh Mart'],
});

const emptyChartInput = (): ReceiptBudgetBuildInput => ({
  categories: [],
  flows: [],
  merchants: [
    merchant('FRESHMART', 'Fresh Mart', 7),
    merchant('PGEELECTRIC', 'PG&E Electric', 30),
  ],
  products: [product('milk', 'Milk')],
});

describe('isBuildStubEnabled', () => {
  it('is off by default and on only for E2E_STUB_BUILD=1', () => {
    expect(isBuildStubEnabled()).toBe(false);
    process.env.E2E_STUB_BUILD = '1';
    expect(isBuildStubEnabled()).toBe(true);
  });
});

describe('stubCadenceForGap', () => {
  it('maps spacing evidence to the cadence vocabulary deterministically', () => {
    expect(stubCadenceForGap(null)).toBe('monthly');
    expect(stubCadenceForGap(7)).toBe('weekly');
    expect(stubCadenceForGap(30)).toBe('monthly');
    expect(stubCadenceForGap(90)).toBe('quarterly');
    expect(stubCadenceForGap(365)).toBe('yearly');
  });
});

describe('the canonical placement map (E11)', () => {
  it('targets only real nodes of the canonical tree', () => {
    // The stub deliberately hardcodes the names instead of importing the
    // tree, so a rename must FAIL here rather than silently change what the
    // e2e screens (and the published screenshots) depict.
    const topLevel = new Map(
      CANONICAL_CATEGORY_TREE.map((category) => [
        category.nm,
        category.sub.map((sub) => sub.nm),
      ]),
    );
    const targets = [
      ...STUB_MERCHANT_PLACEMENTS.map(([, placement]) => placement),
      STUB_FALLBACK_PLACEMENT,
    ];
    for (const placement of targets) {
      const subs = topLevel.get(placement.category);
      expect(
        subs,
        `unknown top-level category ${placement.category}`,
      ).toBeDefined();
      if (placement.subcategory !== null) {
        expect(
          subs,
          `${placement.category} has no subcategory ${placement.subcategory}`,
        ).toContain(placement.subcategory);
      }
    }
  });

  it('places merchants by keyword, first match wins, unknown ones on the fallback', () => {
    expect(stubPlacementForMerchant('Walmart')).toEqual({
      category: 'Food',
      subcategory: 'Groceries',
    });
    expect(stubPlacementForMerchant('Corner Cafe')).toEqual({
      category: 'Food',
      subcategory: 'Dining Out',
    });
    expect(stubPlacementForMerchant('Shell #1420')).toEqual({
      category: 'Transportation',
      subcategory: 'Gas',
    });
    expect(stubPlacementForMerchant('Valley Electric Co-op')).toEqual({
      category: 'Utilities',
      subcategory: 'Electric',
    });
    expect(stubPlacementForMerchant('Zzyzx Trading Post')).toEqual(
      STUB_FALLBACK_PLACEMENT,
    );
    // Case-insensitive on the merchant name.
    expect(stubPlacementForMerchant('CORNER CAFE')).toEqual(
      stubPlacementForMerchant('corner cafe'),
    );
  });
});

describe('stubReceiptBudgetBuildContent', () => {
  it('appends the canonical parents and subcategories on an empty chart', () => {
    const input = emptyChartInput();
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    // Parents before children, each subcategory pointing at its own parent.
    expect(validation.value.newCategories.map((c) => c.name)).toEqual([
      'Food',
      'Groceries',
      'Utilities',
      'Electric',
    ]);
    expect(validation.value.newCategories.map((c) => c.parentNewIndex)).toEqual(
      [null, 1, null, 3],
    );
    expect(validation.value.flows.map((f) => f.name)).toEqual([
      'Fresh Mart',
      'PG&E Electric',
    ]);
    // Each flow lands on its own appended subcategory, never a catch-all.
    expect(validation.value.flows.map((f) => f.newCategoryIndex)).toEqual([
      2, 4,
    ]);
    expect(validation.value.flows.map((f) => f.cadence)).toEqual([
      'weekly',
      'monthly',
    ]);
    // Products get skip verdicts (0/0): recorded, never budgeted.
    const productRules = validation.value.rules.filter(
      (r) => r.kind === 'product',
    );
    expect(productRules).toEqual([
      {
        kind: 'product',
        key: 'milk',
        existingFlowId: null,
        newFlowIndex: null,
      },
    ]);
  });

  it('is deterministic: identical input, identical content', () => {
    const input = emptyChartInput();
    expect(stubReceiptBudgetBuildContent(input)).toBe(
      stubReceiptBudgetBuildContent(input),
    );
  });

  it('shares one appended category between merchants that map to the same place', () => {
    const input: ReceiptBudgetBuildInput = {
      categories: [],
      flows: [],
      merchants: [merchant('KROGER', 'Kroger', 7), merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories.map((c) => c.name)).toEqual([
      'Food',
      'Groceries',
    ]);
    expect(validation.value.flows.map((f) => f.newCategoryIndex)).toEqual([
      2, 2,
    ]);
  });

  it('selects the chart categories it already has instead of colliding', () => {
    // A re-run after an applied build: the chart now HAS Food > Groceries;
    // appending either again would be a name collision the validator rejects.
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Income', parentId: null, typ: 'I' },
        { id: 'c2', nm: 'Food', parentId: null, typ: 'E' },
        { id: 'c3', nm: 'Groceries', parentId: 'c2', typ: 'E' },
      ],
      flows: [],
      merchants: [merchant('COSTCO', 'Costco', 14)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories).toEqual([]);
    expect(validation.value.flows[0]?.categoryId).toBe('c3');
  });

  it('appends only the missing half when the parent already exists', () => {
    const input: ReceiptBudgetBuildInput = {
      categories: [{ id: 'c1', nm: 'Food', parentId: null, typ: 'E' }],
      flows: [],
      merchants: [merchant('SAFEWAY', 'Safeway', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories).toEqual([
      {
        index: 1,
        name: 'Groceries',
        parentCategoryId: 'c1',
        parentNewIndex: null,
      },
    ]);
    expect(validation.value.flows[0]?.newCategoryIndex).toBe(1);
  });

  it('falls back to the parent category when the subcategory name is taken by a non-expense category', () => {
    // "Groceries" exists as a TRANSFER category: the validator would reject
    // both selecting it (flows need an expense category) and appending it
    // (name collision), so the flow lands on Food instead.
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Food', parentId: null, typ: 'E' },
        { id: 'c2', nm: 'Groceries', parentId: null, typ: 'T' },
      ],
      flows: [],
      merchants: [merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories).toEqual([]);
    expect(validation.value.flows[0]?.categoryId).toBe('c1');
  });

  it('lands on the first existing top-level expense category when even the fallback name is taken', () => {
    // Food, Groceries, AND Services are all non-expense here, so nothing on
    // the canonical path can be selected or appended; the last resort is a
    // real expense category the chart already has.
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Food', parentId: null, typ: 'I' },
        { id: 'c2', nm: 'Groceries', parentId: null, typ: 'I' },
        { id: 'c3', nm: 'Services', parentId: null, typ: 'T' },
        { id: 'c4', nm: 'Everyday', parentId: null, typ: 'E' },
      ],
      flows: [],
      merchants: [merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories).toEqual([]);
    expect(validation.value.flows[0]?.categoryId).toBe('c4');
  });

  it('fails the validator loudly when no placement is possible at all', () => {
    // Documented out-of-scope case: every canonical name is taken by a
    // non-expense category and the chart holds NO expense category. The stub
    // emits a placement-less flow, which the REAL validator rejects, so the
    // job fails retryably instead of inventing a chart row.
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Food', parentId: null, typ: 'I' },
        { id: 'c2', nm: 'Groceries', parentId: null, typ: 'I' },
        { id: 'c3', nm: 'Services', parentId: null, typ: 'T' },
      ],
      flows: [],
      merchants: [merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    expect(validation.reason).toContain('exactly one placement required');
  });

  it('falls back to the fallback category when the whole mapped branch is unusable', () => {
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Food', parentId: null, typ: 'I' },
        { id: 'c2', nm: 'Groceries', parentId: null, typ: 'I' },
      ],
      flows: [],
      merchants: [merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories.map((c) => c.name)).toEqual([
      STUB_FALLBACK_PLACEMENT.category,
    ]);
    expect(validation.value.flows[0]?.newCategoryIndex).toBe(1);
  });

  it('never parents a subcategory under another subcategory (charts are two levels)', () => {
    // The chart already nests "Food" UNDER something: it cannot parent
    // Groceries, so the flow lands on Food itself.
    const input: ReceiptBudgetBuildInput = {
      categories: [
        { id: 'c1', nm: 'Living', parentId: null, typ: 'E' },
        { id: 'c2', nm: 'Food', parentId: 'c1', typ: 'E' },
      ],
      flows: [],
      merchants: [merchant('ALDI', 'Aldi', 7)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.newCategories.map((c) => c.name)).toEqual([
      STUB_FALLBACK_PLACEMENT.category,
    ]);
    expect(validation.value.flows[0]?.newCategoryIndex).toBe(1);
  });

  it('caps flow names at the schema limit (50 chars)', () => {
    const longName = 'X'.repeat(80);
    const input: ReceiptBudgetBuildInput = {
      categories: [],
      flows: [],
      merchants: [merchant('LONG', longName, 30)],
      products: [],
    };
    const validation = validateReceiptBudgetBuildResponse(
      stubReceiptBudgetBuildContent(input),
      input,
    );
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(validation.value.flows[0]?.name).toBe('X'.repeat(50));
  });
});
