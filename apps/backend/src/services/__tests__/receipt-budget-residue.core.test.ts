/**
 * Residue math + build-input hash tests (receipt-based budgeting v2, slice
 * S3; decision E8) for `receipt-budget-residue.core.ts`. Pure fixtures, no
 * DB: coverage rules (which merchants/products reach the model), evidence
 * aggregation (counts, spans, gaps, spend, samples), significance floors,
 * caps/ordering, and the canonical-JSON hash's stability contract.
 */

import { describe, it, expect } from 'bun:test';
import {
  computeResidue,
  hashReceiptBudgetBuildInput,
  type SyncRuleLite,
} from '../receipt-budget-residue.core';
import type {
  ReportFacts,
  ReportReceipt,
  ReportLine,
} from '../receipt-reports.compute';
import type { ReceiptBudgetBuildInput } from '../receipt-budget-build.core';
import {
  RECEIPT_RESIDUE_MAX_MERCHANTS,
  RECEIPT_RESIDUE_MAX_PRODUCTS,
  RECEIPT_RESIDUE_PRODUCT_MIN_CENTS,
  RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES,
  RECEIPT_RESIDUE_SAMPLE_PRODUCTS,
  RECEIPT_RESIDUE_SEEN_AT,
} from '@my-eb-app/shared/schemas/budget-tracker';

// --- fixture helpers --------------------------------------------------------

let nextReceipt = 0;

function receipt(
  merchant: string,
  date: string,
  totalCents: number,
  over: Partial<ReportReceipt> = {},
): ReportReceipt {
  nextReceipt += 1;
  return {
    id: `r${nextReceipt}`,
    date,
    merchant,
    merchantDisplay: merchant === '' ? '' : `${merchant} Store`,
    totalCents,
    cur: 'USD',
    ...over,
  };
}

function line(
  rcptId: string,
  prod: string | null,
  totalCents: number,
  over: Partial<ReportLine> = {},
): ReportLine {
  return {
    rcptId,
    prod,
    name: prod,
    qty: null,
    unit: null,
    unitPriceCents: null,
    totalCents,
    isDiscount: false,
    ...over,
  };
}

function facts(
  receipts: ReportReceipt[],
  lines: ReportLine[] = [],
): ReportFacts {
  return { receipts, lines };
}

const mRule = (
  key: string,
  flowId: string | null,
  source: 'M' | 'A' = 'M',
): SyncRuleLite => ({ kind: 'M', key, flowId, source });
const pSkip = (key: string, source: 'M' | 'A' = 'A'): SyncRuleLite => ({
  kind: 'P',
  key,
  flowId: null,
  source,
});

// merchantRuleKey itself is pinned in receipt-merchant-key.test.ts, which
// also proves the E8 byte-identity contract through the live row mappings.

// --- residue: merchant coverage ---------------------------------------------

describe('computeResidue merchant coverage', () => {
  it('an unruled merchant is residue; ruled (route or skip) merchants are not', () => {
    const f = facts([
      receipt('routed-mart', '2026-07-01', 1000),
      receipt('skipped-mart', '2026-07-02', 2000),
      receipt('new-mart', '2026-07-03', 3000),
    ]);
    const { merchants } = computeResidue(
      f,
      [mRule('routed-mart', 'flow-1'), mRule('skipped-mart', null)],
      new Set(),
    );
    expect(merchants.map((m) => m.merchant)).toEqual(['new-mart']);
  });

  it('receipts with no merchant key never form a residue merchant (nothing durable to key on)', () => {
    const f = facts([receipt('', '2026-07-01', 9000)]);
    const { merchants } = computeResidue(f, [], new Set());
    expect(merchants).toEqual([]);
  });

  it('aggregates evidence: count, span, median gap over distinct dates, spend, display name', () => {
    const f = facts([
      receipt('green basket', '2026-07-01', 1000),
      receipt('green basket', '2026-07-01', 500), // same-day: one distinct date
      receipt('green basket', '2026-07-08', 1500),
      receipt('green basket', '2026-07-22', 2000),
    ]);
    const { merchants } = computeResidue(f, [], new Set());
    expect(merchants).toHaveLength(1);
    const m = merchants[0];
    expect(m.merchant).toBe('green basket');
    expect(m.nm).toBe('green basket Store');
    expect(m.receiptCount).toBe(4);
    expect(m.firstDate).toBe('2026-07-01');
    expect(m.lastDate).toBe('2026-07-22');
    // Distinct dates 07-01, 07-08, 07-22 -> gaps [7, 14] -> median 10.5 -> 11
    expect(m.typicalGapDays).toBe(11);
    expect(m.totalCents).toBe(5000);
  });

  it('a single-date merchant has null typicalGapDays', () => {
    const f = facts([
      receipt('once', '2026-07-01', 700),
      receipt('once', '2026-07-01', 800),
    ]);
    const { merchants } = computeResidue(f, [], new Set());
    expect(merchants[0].typicalGapDays).toBeNull();
  });

  it('sampleProducts lists the merchant lines by frequency, capped', () => {
    const r1 = receipt('bigbox', '2026-07-01', 5000);
    const r2 = receipt('bigbox', '2026-07-08', 5000);
    const lines: ReportLine[] = [
      line(r1.id, 'dog-food', 2000, { name: 'Dog food' }),
      line(r2.id, 'dog-food', 2000, { name: 'Dog food' }),
      line(r1.id, 'towels', 500, { name: 'Paper towels' }),
      // Discount lines and blank names never become samples.
      line(r1.id, 'coupon', -100, { name: 'COUPON', isDiscount: true }),
      line(r2.id, null, 300, { name: null }),
      // Overflow the cap with one-off names.
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((n) =>
        line(r2.id, `p-${n}`, 100, { name: `P ${n}` }),
      ),
    ];
    const { merchants } = computeResidue(facts([r1, r2], lines), [], new Set());
    const samples = merchants[0].sampleProducts;
    expect(samples).toHaveLength(RECEIPT_RESIDUE_SAMPLE_PRODUCTS);
    expect(samples[0]).toBe('Dog food'); // most frequent first
    expect(samples).toContain('Paper towels');
    expect(samples).not.toContain('COUPON');
  });
});

// --- residue: product coverage ----------------------------------------------

describe('computeResidue product coverage', () => {
  const bigbox = () => {
    const r1 = receipt('bigbox', '2026-05-02', 30000);
    const r2 = receipt('bigbox', '2026-06-01', 30000);
    return { r1, r2 };
  };

  it('splits a mixed basket in ONE pass: unruled merchant + its uncovered products are residue together', () => {
    const { r1, r2 } = bigbox();
    const lines = [
      line(r1.id, 'dog-food-24lb', 5490, { name: 'Dog food 24 lb' }),
      line(r2.id, 'dog-food-24lb', 5490, { name: 'Dog food 24 lb' }),
      line(r1.id, 'folding-patio-chair', 7999, { name: 'Folding patio chair' }),
      line(r1.id, 'paper-towels', 1500, { name: 'Paper towels' }),
    ];
    const { merchants, products } = computeResidue(
      facts([r1, r2], lines),
      [],
      new Set(['paper-towels']), // already mapped -> covered
    );
    expect(merchants.map((m) => m.merchant)).toEqual(['bigbox']);
    // dog food (repeated) and the chair (>= $50 one-off) are residue; the
    // mapped paper towels are not.
    expect(products.map((p) => p.product).sort()).toEqual([
      'dog-food-24lb',
      'folding-patio-chair',
    ]);
    const chair = products.find((p) => p.product === 'folding-patio-chair')!;
    expect(chair.occurrenceCount).toBe(1);
    expect(chair.typicalGapDays).toBeNull();
    expect(chair.seenAt).toEqual(['bigbox Store']);
  });

  it('products at a skip-ruled merchant stay eligible (mixed basket, second sync)', () => {
    const { r1, r2 } = bigbox();
    const lines = [
      line(r1.id, 'dog-food-24lb', 5490),
      line(r2.id, 'dog-food-24lb', 5490),
    ];
    const { merchants, products } = computeResidue(
      facts([r1, r2], lines),
      [mRule('bigbox', null)],
      new Set(),
    );
    expect(merchants).toEqual([]); // skip rule covers the merchant itself
    expect(products.map((p) => p.product)).toEqual(['dog-food-24lb']);
  });

  it('a ROUTING merchant rule covers all its products wholesale', () => {
    const { r1, r2 } = bigbox();
    const lines = [
      line(r1.id, 'dog-food-24lb', 5490),
      line(r2.id, 'dog-food-24lb', 5490),
    ];
    const { products } = computeResidue(
      facts([r1, r2], lines),
      [mRule('bigbox', 'flow-1', 'A')],
      new Set(),
    );
    expect(products).toEqual([]);
  });

  it('a kind-P skip rule covers a product like a mapping does', () => {
    const { r1, r2 } = bigbox();
    const lines = [
      line(r1.id, 'dog-food-24lb', 5490),
      line(r2.id, 'dog-food-24lb', 5490),
    ];
    const { products } = computeResidue(
      facts([r1, r2], lines),
      [pSkip('dog-food-24lb')],
      new Set(),
    );
    expect(products).toEqual([]);
  });

  it('applies the significance floors: repeated OR large, never small one-offs', () => {
    const r1 = receipt('corner', '2026-07-01', 20000);
    const r2 = receipt('corner', '2026-07-15', 20000);
    const lines = [
      // Repeated cheap item: in (occurrences floor).
      line(r1.id, 'milk', 399),
      line(r2.id, 'milk', 399),
      // One-off at exactly the cents floor: in.
      line(r1.id, 'vacuum', RECEIPT_RESIDUE_PRODUCT_MIN_CENTS),
      // One-off below both floors: out.
      line(r2.id, 'candy-bar', 199),
    ];
    expect(RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES).toBe(2);
    const { products } = computeResidue(facts([r1, r2], lines), [], new Set());
    expect(products.map((p) => p.product).sort()).toEqual(['milk', 'vacuum']);
  });

  it('products from merchant-less receipts surface individually (no merchant verdict can ever cover them)', () => {
    const r1 = receipt('', '2026-07-01', 6000);
    const lines = [line(r1.id, 'vacuum', 6000, { name: 'Vacuum' })];
    const { merchants, products } = computeResidue(
      facts([r1], lines),
      [],
      new Set(),
    );
    expect(merchants).toEqual([]);
    expect(products.map((p) => p.product)).toEqual(['vacuum']);
    expect(products[0].seenAt).toEqual([]); // no display name to show
  });

  it('caps seenAt to the most frequent merchants', () => {
    const receipts = ['a', 'b', 'c', 'd', 'e', 'f'].map((m, i) =>
      receipt(`mart-${m}`, `2026-07-0${i + 1}`, 3000),
    );
    const lines = receipts.map((r) => line(r.id, 'batteries', 1200));
    const { products } = computeResidue(facts(receipts, lines), [], new Set());
    expect(products[0].seenAt).toHaveLength(RECEIPT_RESIDUE_SEEN_AT);
  });
});

// --- residue: ordering + caps -----------------------------------------------

describe('computeResidue ordering and caps', () => {
  it('ranks by observed spend then key, and cuts at the caps', () => {
    const receipts: ReportReceipt[] = [];
    for (let i = 0; i < RECEIPT_RESIDUE_MAX_MERCHANTS + 5; i++) {
      const id = String(i).padStart(2, '0');
      receipts.push(receipt(`mart-${id}`, '2026-07-01', (i + 1) * 100));
    }
    // Two merchants tie on spend -> key ascending breaks the tie.
    receipts.push(receipt('tie-b', '2026-07-02', 999900));
    receipts.push(receipt('tie-a', '2026-07-02', 999900));
    const { merchants } = computeResidue(facts(receipts), [], new Set());
    expect(merchants).toHaveLength(RECEIPT_RESIDUE_MAX_MERCHANTS);
    expect(merchants[0].merchant).toBe('tie-a');
    expect(merchants[1].merchant).toBe('tie-b');
    // The cut removes the LOWEST spenders.
    expect(merchants.map((m) => m.merchant)).not.toContain('mart-00');
  });

  it('caps residue products the same way', () => {
    const r = receipt('mega', '2026-07-01', 10_000_000);
    const lines: ReportLine[] = [];
    for (let i = 0; i < RECEIPT_RESIDUE_MAX_PRODUCTS + 3; i++) {
      const id = String(i).padStart(2, '0');
      lines.push(
        line(r.id, `prod-${id}`, RECEIPT_RESIDUE_PRODUCT_MIN_CENTS + i),
      );
    }
    const { products } = computeResidue(facts([r], lines), [], new Set());
    expect(products).toHaveLength(RECEIPT_RESIDUE_MAX_PRODUCTS);
    expect(products[0].product).toBe(
      `prod-${String(RECEIPT_RESIDUE_MAX_PRODUCTS + 2).padStart(2, '0')}`,
    );
  });
});

// --- hash -------------------------------------------------------------------

function buildInput(
  over: Partial<ReceiptBudgetBuildInput> = {},
): ReceiptBudgetBuildInput {
  return {
    categories: [
      { id: 'c1', nm: 'Food', parentId: null, typ: 'E' },
      { id: 'c2', nm: 'Groceries', parentId: 'c1', typ: 'E' },
    ],
    flows: [{ id: 'f1', nm: 'Groceries', categoryNm: 'Groceries', typ: 'E' }],
    merchants: [
      {
        merchant: 'bigbox',
        nm: 'Bigbox',
        receiptCount: 2,
        firstDate: '2026-05-02',
        lastDate: '2026-06-01',
        typicalGapDays: 30,
        totalCents: 60000,
        sampleProducts: ['Dog food'],
      },
    ],
    products: [],
    ...over,
  };
}

describe('hashReceiptBudgetBuildInput', () => {
  it('is a sha256 hex string, stable across runs', () => {
    const h1 = hashReceiptBudgetBuildInput(buildInput());
    const h2 = hashReceiptBudgetBuildInput(buildInput());
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    expect(h1).toBe(h2);
  });

  it('ignores object key construction order (canonical JSON)', () => {
    const reordered = hashReceiptBudgetBuildInput({
      products: [],
      merchants: buildInput().merchants,
      flows: buildInput().flows,
      // Same category objects with keys written in a different order.
      categories: [
        { typ: 'E', parentId: null, nm: 'Food', id: 'c1' },
        { nm: 'Groceries', id: 'c2', typ: 'E', parentId: 'c1' },
      ],
    });
    expect(reordered).toBe(hashReceiptBudgetBuildInput(buildInput()));
  });

  it('changes when any field changes', () => {
    const base = hashReceiptBudgetBuildInput(buildInput());
    const renamed = hashReceiptBudgetBuildInput(
      buildInput({
        flows: [{ id: 'f1', nm: 'Renamed', categoryNm: 'Groceries', typ: 'E' }],
      }),
    );
    const moreEvidence = hashReceiptBudgetBuildInput(
      buildInput({
        merchants: [{ ...buildInput().merchants[0], receiptCount: 3 }],
      }),
    );
    expect(renamed).not.toBe(base);
    expect(moreEvidence).not.toBe(base);
  });

  it('treats array order as meaning (prompt numbering)', () => {
    const twoCats = buildInput({
      categories: [
        { id: 'c1', nm: 'Food', parentId: null, typ: 'E' },
        { id: 'c3', nm: 'Pets', parentId: null, typ: 'E' },
      ],
    });
    const swapped = buildInput({
      categories: [
        { id: 'c3', nm: 'Pets', parentId: null, typ: 'E' },
        { id: 'c1', nm: 'Food', parentId: null, typ: 'E' },
      ],
    });
    expect(hashReceiptBudgetBuildInput(twoCats)).not.toBe(
      hashReceiptBudgetBuildInput(swapped),
    );
  });

  it('distinguishes null from absent-by-undefined consistently', () => {
    const withNull = buildInput({
      merchants: [{ ...buildInput().merchants[0], typicalGapDays: null }],
    });
    expect(hashReceiptBudgetBuildInput(withNull)).not.toBe(
      hashReceiptBudgetBuildInput(buildInput()),
    );
  });
});
