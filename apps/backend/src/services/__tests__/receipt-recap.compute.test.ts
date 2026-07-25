/**
 * Pure recap computation tests (reports rebuild).
 *
 * Fixtures with hand-computed answers for the counters (now over PAID receipt
 * totals), top store, top products, basis-aware movers, the year price-trend
 * floor, delights, and the sparse / empty degradation.
 */

import { describe, test, expect } from 'bun:test';
import { computeRecap } from '../receipt-recap.compute';
import type {
  ReportFacts,
  ReportReceipt,
  ReportLine,
} from '../receipt-reports.compute';

let seq = 0;
function receipt(o: {
  date: string;
  total: number;
  merchant?: string;
}): ReportReceipt {
  const merchant = o.merchant ?? 'Kroger';
  seq += 1;
  return {
    id: `rc-${seq}`,
    date: o.date,
    merchant: merchant.toLowerCase(),
    merchantDisplay: merchant,
    totalCents: o.total,
    cur: 'USD',
  };
}

function line(
  rcptId: string,
  o: Partial<ReportLine> & { prod: string; totalCents: number },
): ReportLine {
  return {
    rcptId,
    name: o.prod,
    qty: 1,
    unit: 'gal',
    unitPriceCents: null,
    isDiscount: false,
    ...o,
  };
}

/** A 2025 with two milk buys (plus 2024 baseline buys for the movers). */
function yearFixture(): ReportFacts {
  const receipts: ReportReceipt[] = [];
  const lines: ReportLine[] = [];
  // Pre-period baseline: milk at $3.00/gal twice in 2024.
  for (const date of ['2024-10-05', '2024-12-05']) {
    const r = receipt({ date, total: 300 });
    receipts.push(r);
    lines.push(line(r.id, { prod: 'milk', totalCents: 300 }));
  }
  // 2025: January has two receipts (busiest month), milk moved to $3.50.
  const jan1 = receipt({ date: '2025-01-05', total: 2000 });
  const jan2 = receipt({ date: '2025-01-20', total: 1500 });
  const jun = receipt({ date: '2025-06-10', total: 1000, merchant: 'Walmart' });
  receipts.push(jan1, jan2, jun);
  lines.push(
    line(jan1.id, { prod: 'milk', totalCents: 350 }),
    line(jan1.id, { prod: 'eggs', totalCents: 420, unit: 'ct', qty: 12 }),
    line(jan2.id, { prod: 'milk', totalCents: 350 }),
    line(jun.id, { prod: 'bread', totalCents: 250, unit: null, qty: 1 }),
  );
  return { receipts, lines };
}

describe('computeRecap (year)', () => {
  const recap = computeRecap(yearFixture(), 'USD', 'year', '2025', 'free');

  test('counters count what was paid in the period only', () => {
    expect(recap.state).toBe('ready');
    expect(recap.receiptsScanned).toBe(3);
    expect(recap.itemsBought).toBe(4);
    expect(recap.totalSpend).toBe(2000 + 1500 + 1000);
    expect(recap.storesVisited).toBe(2);
  });

  test('top store is the most-visited store of the period', () => {
    expect(recap.topStore).toEqual({
      store: 'Kroger',
      visits: 2,
      spend: 3500,
    });
  });

  test('top products rank by period spend', () => {
    expect(recap.topProducts![0].prod).toBe('milk');
    expect(recap.topProducts![0].total).toBe(700);
    expect(recap.topProducts![0].count).toBe(2);
  });

  test('movers are basis-aware with both windows floored', () => {
    // milk qualifies (2 period + 2 pre-period conforming gal purchases):
    // 350 vs 300 per gallon = +16.7%.
    const milk = recap.movers!.find((m) => m.prod === 'milk')!;
    expect(milk.pct).toBeCloseTo(16.7, 1);
    expect(milk.displayUnit).toBe('gal');
    // eggs and bread have no pre-period history -> never movers.
    expect(recap.movers!.some((m) => m.prod === 'eggs')).toBe(false);
  });

  test('the year price trend is suppressed below the product floor', () => {
    // Only one qualifying product (milk) < RECAP_TREND_MIN_PRODUCTS.
    expect(recap.priceTrendPct).toBeNull();
  });

  test('year delights include busiest month and stores visited', () => {
    const kinds = recap.delights!.map((d) => d.kind);
    expect(kinds).toContain('busiest-month');
    expect(kinds).toContain('stores-visited');
    const busiest = recap.delights!.find((d) => d.kind === 'busiest-month')!;
    expect(busiest.name).toBe('January');
    expect(busiest.value).toBe(2);
    const haul = recap.delights!.find((d) => d.kind === 'biggest-haul')!;
    expect(haul.value).toBe(2000);
  });

  test('tier is telemetry only: identical stats for premium', () => {
    const premium = computeRecap(
      yearFixture(),
      'USD',
      'year',
      '2025',
      'premium',
    );
    expect({ ...premium, tier: 'free' }).toEqual({ ...recap, tier: 'free' });
  });
});

describe('computeRecap (month)', () => {
  test('scopes to the calendar month and omits year-only delights', () => {
    const recap = computeRecap(
      yearFixture(),
      'USD',
      'month',
      '2025-01',
      'free',
    );
    expect(recap.receiptsScanned).toBe(2);
    expect(recap.totalSpend).toBe(3500);
    expect(recap.priceTrendPct).toBeNull(); // never for months
    const kinds = (recap.delights ?? []).map((d) => d.kind);
    expect(kinds).not.toContain('busiest-month');
    expect(kinds).not.toContain('stores-visited');
  });

  test('a below-threshold month degrades to sparse, an empty one to empty', () => {
    const sparse = computeRecap(
      yearFixture(),
      'USD',
      'month',
      '2025-06',
      'free',
    );
    expect(sparse.state).toBe('sparse');
    expect(sparse.receiptsScanned).toBe(1);

    const empty = computeRecap(
      yearFixture(),
      'USD',
      'month',
      '2025-03',
      'free',
    );
    expect(empty.state).toBe('empty');
    expect(empty.topStore).toBeNull();
    expect(empty.topProducts).toBeNull();
  });
});
