/**
 * Unit tests for the pure receipt total-allocation core (slice 1, D2 + Q-a).
 *
 * The non-negotiable invariant on every money path: the per-event bucket amounts
 * sum EXACTLY to the receipt total (subtotals + the split pool), to the cent.
 * These tests pin proportional splitting, the largest-remainder reconciliation,
 * the single labeled "Receipt taxes/fees" line, and the degenerate receipts
 * (single bucket, fee-only, all-discount, total absent, no buckets).
 */

import { describe, test, expect } from 'bun:test';
import {
  allocateReceiptTotals,
  RECEIPT_FEES_LABEL,
  type AllocationBucket,
  type ReceiptTotals,
} from '../receipt/allocate-receipt-totals.core';

/** Build a bucket from a key + a flat list of cent amounts. */
function bucket(key: string, ...cents: number[]): AllocationBucket {
  return {
    key,
    lines: cents.map((totalCents, i) => ({
      lineId: `${key}-${i}`,
      totalCents,
    })),
  };
}

/** Receipt totals helper; tax/tip/subtotal default to null (advisory). */
function totals(partial: Partial<ReceiptTotals>): ReceiptTotals {
  return {
    subtotalCents: null,
    taxCents: null,
    tipCents: null,
    totalCents: null,
    ...partial,
  };
}

describe('allocateReceiptTotals - reconciliation invariant', () => {
  test('bucket amounts sum exactly to the receipt total', () => {
    const result = allocateReceiptTotals(
      [bucket('groceries', 1000, 500), bucket('gifts', 2500)],
      totals({ subtotalCents: 4000, taxCents: 320, totalCents: 4320 }),
    );
    expect(result.allocatedTotalCents).toBe(4320);
    const sum = result.buckets.reduce((s, b) => s + b.amountCents, 0);
    expect(sum).toBe(4320);
  });

  test('pool equals total minus the product subtotal (Q-a: junk reconciles)', () => {
    // product subtotal = 4000; total 4320 -> pool 320 even though only 300 is
    // "tax" - the extra 20 (a bag fee / rounding / junk line) still reconciles.
    const result = allocateReceiptTotals(
      [bucket('groceries', 4000)],
      totals({ subtotalCents: 4000, taxCents: 300, totalCents: 4320 }),
    );
    expect(result.poolCents).toBe(320);
    expect(result.buckets[0].amountCents).toBe(4320);
  });
});

describe('allocateReceiptTotals - proportional split', () => {
  test('splits the pool proportional to each bucket product subtotal', () => {
    // subtotals 3000 / 1000 (75% / 25%), pool 400 -> 300 / 100.
    const result = allocateReceiptTotals(
      [bucket('a', 3000), bucket('b', 1000)],
      totals({ totalCents: 4400 }),
    );
    expect(result.poolCents).toBe(400);
    const [a, b] = result.buckets;
    expect(a.feeLine.amountCents).toBe(300);
    expect(b.feeLine.amountCents).toBe(100);
    expect(a.amountCents).toBe(3300);
    expect(b.amountCents).toBe(1100);
  });

  test('rounding remainder lands on the largest bucket', () => {
    // subtotals 6667 / 3333, pool 100. Ideal: 66.67 / 33.33 -> floors 66 / 33,
    // leftover 1 cent goes to the larger fractional remainder (the .67 bucket).
    const result = allocateReceiptTotals(
      [bucket('big', 6667), bucket('small', 3333)],
      totals({ totalCents: 10100 }),
    );
    const [big, small] = result.buckets;
    expect(big.feeLine.amountCents).toBe(67);
    expect(small.feeLine.amountCents).toBe(33);
    expect(big.feeLine.amountCents + small.feeLine.amountCents).toBe(100);
  });

  test('equal-subtotal tie sends the odd cent to the earlier bucket', () => {
    // subtotals equal, pool 1 cent -> floors 0 / 0, one leftover. Remainders are
    // equal (.5 each); tie-break is larger weight then earlier index -> bucket a.
    const result = allocateReceiptTotals(
      [bucket('a', 5000), bucket('b', 5000)],
      totals({ totalCents: 10001 }),
    );
    expect(result.buckets[0].feeLine.amountCents).toBe(1);
    expect(result.buckets[1].feeLine.amountCents).toBe(0);
    expect(result.allocatedTotalCents).toBe(10001);
  });

  test('three-way split with a multi-cent remainder reconciles exactly', () => {
    // subtotals 100/100/100, pool 10 -> 3.33 each, floors 3/3/3, leftover 1.
    const result = allocateReceiptTotals(
      [bucket('a', 100), bucket('b', 100), bucket('c', 100)],
      totals({ totalCents: 310 }),
    );
    const fees = result.buckets.map((b) => b.feeLine.amountCents);
    expect(fees.reduce((s, f) => s + f, 0)).toBe(10);
    expect(result.allocatedTotalCents).toBe(310);
  });
});

describe('allocateReceiptTotals - single bucket', () => {
  test('the whole pool lands on the one bucket', () => {
    const result = allocateReceiptTotals(
      [bucket('only', 1500, 500)],
      totals({ subtotalCents: 2000, taxCents: 160, totalCents: 2160 }),
    );
    expect(result.buckets).toHaveLength(1);
    expect(result.buckets[0].feeLine.amountCents).toBe(160);
    expect(result.buckets[0].productSubtotalCents).toBe(2000);
    expect(result.buckets[0].amountCents).toBe(2160);
  });
});

describe('allocateReceiptTotals - the synthetic fee line', () => {
  test('every bucket carries exactly one labeled "Receipt taxes/fees" line', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 1000), bucket('b', 1000)],
      totals({ totalCents: 2200 }),
    );
    for (const b of result.buckets) {
      expect(b.feeLine.label).toBe(RECEIPT_FEES_LABEL);
      expect(b.feeLine.label).toBe('Receipt taxes/fees');
    }
  });

  test('bucket amount equals its product subtotal plus its fee line', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 1234), bucket('b', 5678)],
      totals({ totalCents: 7500 }),
    );
    for (const b of result.buckets) {
      expect(b.amountCents).toBe(
        b.productSubtotalCents + b.feeLine.amountCents,
      );
    }
  });

  test('a zero pool yields zero fee lines and amount == subtotal', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 1000), bucket('b', 2000)],
      totals({ subtotalCents: 3000, taxCents: 0, totalCents: 3000 }),
    );
    expect(result.poolCents).toBe(0);
    for (const b of result.buckets) {
      expect(b.feeLine.amountCents).toBe(0);
      expect(b.amountCents).toBe(b.productSubtotalCents);
    }
  });
});

describe('allocateReceiptTotals - discounts netted into product lines', () => {
  test('a negative discount line reduces its bucket subtotal and the split', () => {
    // bucket a: 2000 - 500 discount = 1500 net; bucket b: 1500. pool 300.
    // weights 1500/1500 -> 150 / 150.
    const a: AllocationBucket = {
      key: 'a',
      lines: [
        { lineId: 'a-item', totalCents: 2000 },
        { lineId: 'a-disc', totalCents: -500 },
      ],
    };
    const result = allocateReceiptTotals([a, bucket('b', 1500)], {
      subtotalCents: 3000,
      taxCents: 300,
      tipCents: null,
      totalCents: 3300,
    });
    expect(result.buckets[0].productSubtotalCents).toBe(1500);
    expect(result.buckets[0].feeLine.amountCents).toBe(150);
    expect(result.buckets[1].feeLine.amountCents).toBe(150);
    expect(result.allocatedTotalCents).toBe(3300);
  });
});

describe('allocateReceiptTotals - tip present (restaurant)', () => {
  test('tip is part of the pool via the total and splits proportionally', () => {
    // single bucket eats the full tax + tip pool.
    const result = allocateReceiptTotals(
      [bucket('dining', 4000)],
      totals({
        subtotalCents: 4000,
        taxCents: 350,
        tipCents: 800,
        totalCents: 5150,
      }),
    );
    expect(result.poolCents).toBe(1150); // 350 tax + 800 tip
    expect(result.buckets[0].amountCents).toBe(5150);
  });
});

describe('allocateReceiptTotals - total absent (fallback to tax + tip)', () => {
  test('with no printed total the pool falls back to tax + tip', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 2000), bucket('b', 2000)],
      totals({
        subtotalCents: 4000,
        taxCents: 200,
        tipCents: 100,
        totalCents: null,
      }),
    );
    expect(result.poolCents).toBe(300); // 200 + 100, total ignored (null)
    // pool 300 over equal subtotals -> 150 / 150.
    expect(result.buckets[0].feeLine.amountCents).toBe(150);
    expect(result.buckets[1].feeLine.amountCents).toBe(150);
    expect(result.allocatedTotalCents).toBe(4300);
  });

  test('total absent and no tax/tip yields a zero pool', () => {
    const result = allocateReceiptTotals([bucket('a', 1000)], totals({}));
    expect(result.poolCents).toBe(0);
    expect(result.buckets[0].amountCents).toBe(1000);
  });
});

describe('allocateReceiptTotals - fee-only / zero product value', () => {
  test('zero-subtotal buckets split the pool equally so it still reconciles', () => {
    // both buckets have 0 product value; proportion is undefined -> equal split.
    const result = allocateReceiptTotals(
      [bucket('a', 0), bucket('b', 0)],
      totals({ totalCents: 200 }),
    );
    expect(result.poolCents).toBe(200);
    expect(result.buckets[0].feeLine.amountCents).toBe(100);
    expect(result.buckets[1].feeLine.amountCents).toBe(100);
    expect(result.allocatedTotalCents).toBe(200);
  });

  test('odd-cent equal split reconciles to the total', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 0), bucket('b', 0), bucket('c', 0)],
      totals({ totalCents: 100 }),
    );
    const fees = result.buckets.map((b) => b.feeLine.amountCents);
    expect(fees.reduce((s, f) => s + f, 0)).toBe(100);
  });
});

describe('allocateReceiptTotals - negative pool (un-netted discount)', () => {
  test('a total below the product subtotal allocates negative shares and reconciles', () => {
    // product subtotal 5000, total 4800 -> pool -200 (a store-level discount).
    const result = allocateReceiptTotals(
      [bucket('a', 2500), bucket('b', 2500)],
      totals({ subtotalCents: 5000, totalCents: 4800 }),
    );
    expect(result.poolCents).toBe(-200);
    const sum = result.buckets.reduce((s, b) => s + b.feeLine.amountCents, 0);
    expect(sum).toBe(-200);
    expect(result.allocatedTotalCents).toBe(4800);
  });
});

describe('allocateReceiptTotals - no buckets', () => {
  test('returns an empty result with a zero pool', () => {
    const result = allocateReceiptTotals(
      [],
      totals({ subtotalCents: 1000, taxCents: 80, totalCents: 1080 }),
    );
    expect(result.buckets).toHaveLength(0);
    expect(result.poolCents).toBe(0);
    expect(result.allocatedTotalCents).toBe(0);
  });
});

describe('allocateReceiptTotals - product line passthrough', () => {
  test('each bucket keeps its original product lines unchanged', () => {
    const result = allocateReceiptTotals(
      [bucket('a', 700, 300)],
      totals({ totalCents: 1100 }),
    );
    expect(result.buckets[0].productLines).toEqual([
      { lineId: 'a-0', totalCents: 700 },
      { lineId: 'a-1', totalCents: 300 },
    ]);
  });
});
