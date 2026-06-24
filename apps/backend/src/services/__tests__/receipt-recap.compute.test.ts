/**
 * Pure recap computation tests (receipt Plan 2, Phase 2.0c).
 *
 * Fixtures with hand-computed answers for every recap stat (counters, top
 * store, top products, savings, inflation, movers, delights), the year-vs-month
 * differences (inflation is year-only; busiest-month / stores-visited delights
 * are year-only), premium-vs-free gating, and the sparse / empty degradation.
 */

import { describe, test, expect } from 'bun:test';
import { computeRecap } from '../receipt-recap.compute';
import type { InsightFact } from '../receipt-insights.compute';

let seq = 0;
function f(o: {
  prod: string;
  date: string;
  price: number; // effective per-unit price (cents)
  total?: number; // line total (cents); defaults to price
  qty?: number | null;
  unit?: string | null;
  merchant?: string;
  name?: string;
  corrected?: boolean;
  cur?: string;
  rcptId?: string;
}): InsightFact {
  const merchant = o.merchant ?? 'STORE';
  return {
    prod: o.prod,
    name: o.name ?? o.prod,
    merchant,
    merchantDisplay: merchant,
    date: o.date,
    effPrice: o.price,
    total: o.total ?? o.price,
    qty: o.qty ?? null,
    unit: o.unit ?? null,
    cur: o.cur ?? 'USD',
    corrected: o.corrected ?? false,
    rcptId: o.rcptId ?? `rc-${++seq}`,
  };
}

/**
 * A coherent 2025 year of receipts plus one pre-period (2024-12) purchase so
 * the mover baseline has history. Kroger is the loyal store; January is the
 * busiest month (two receipts); milk is the most-bought product.
 */
const YEAR_FACTS: InsightFact[] = [
  // pre-period baseline for movers
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2024-12-01',
    price: 300,
    rcptId: 'r0',
  }),
  // 2025
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2025-01-10',
    price: 320,
    merchant: 'Kroger',
    rcptId: 'rA',
  }),
  f({
    prod: 'eggs',
    name: 'Eggs',
    date: '2025-01-10',
    price: 250,
    merchant: 'Kroger',
    rcptId: 'rA',
  }),
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2025-01-25',
    price: 310,
    merchant: 'Kroger',
    rcptId: 'rA2',
  }),
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2025-03-15',
    price: 340,
    merchant: 'Kroger',
    rcptId: 'rB',
  }),
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2025-06-20',
    price: 360,
    merchant: 'Walmart',
    rcptId: 'rC',
  }),
  f({
    prod: 'eggs',
    name: 'Eggs',
    date: '2025-06-20',
    price: 240,
    merchant: 'Walmart',
    rcptId: 'rC',
  }),
  f({
    prod: 'milk',
    name: 'Milk',
    date: '2025-09-05',
    price: 380,
    merchant: 'Kroger',
    rcptId: 'rD',
  }),
  f({
    prod: 'bread',
    name: 'Bread',
    date: '2025-09-05',
    price: 200,
    merchant: 'Kroger',
    rcptId: 'rD',
  }),
];

describe('computeRecap - year (premium)', () => {
  const r = computeRecap(YEAR_FACTS, 'year', '2025', 'premium');

  test('headline counters cover only the period', () => {
    expect(r.period).toBe('year');
    expect(r.key).toBe('2025');
    expect(r.tier).toBe('premium');
    expect(r.state).toBe('ready');
    expect(r.cur).toBe('USD');
    expect(r.receiptsScanned).toBe(5); // rA, rA2, rB, rC, rD (r0 is pre-period)
    expect(r.itemsBought).toBe(8);
    expect(r.totalSpend).toBe(2400);
    expect(r.storesVisited).toBe(2);
  });

  test('top store is the most-visited (distinct receipts), with its spend', () => {
    expect(r.topStore).toEqual({ store: 'Kroger', visits: 4, spend: 1800 });
  });

  test('top products rank by spend', () => {
    expect(r.topProducts!.map((p) => p.prod)).toEqual([
      'milk',
      'eggs',
      'bread',
    ]);
    expect(r.topProducts![0]).toMatchObject({ total: 1710, count: 5 });
  });

  test('savings sums below-own-median purchases', () => {
    // milk median 340 -> 310 (+30) & 320 (+20); eggs median 245 -> 240 (+5)
    expect(r.savings!.total).toBe(55);
    expect(r.savings!.count).toBe(3);
  });

  test('personal inflation is populated for a year and is positive', () => {
    expect(r.inflationPct).not.toBeNull();
    expect(r.inflationPct!).toBeGreaterThan(0);
  });

  test('movers compare the period median to the pre-period median', () => {
    // milk: pre-period median 300, 2025 median 340 -> +13.3%
    expect(r.movers).toHaveLength(1);
    expect(r.movers![0]).toEqual({
      prod: 'milk',
      name: 'Milk',
      pct: 13.3,
      current: 340,
      baseline: 300,
    });
  });

  test('delights: most-bought, biggest-haul, busiest-month, stores-visited', () => {
    const byKind = Object.fromEntries(r.delights!.map((d) => [d.kind, d]));
    expect(byKind['most-bought']).toMatchObject({ name: 'Milk', value: 5 });
    expect(byKind['biggest-haul']).toMatchObject({ value: 600 }); // rC = 360+240
    expect(byKind['busiest-month']).toMatchObject({
      name: 'January',
      value: 2,
    });
    expect(byKind['stores-visited']).toMatchObject({ value: 2 });
  });
});

// Plan 2 decision 10: recaps are FREE for everyone (the shareable viral
// artifact), so a free recap carries the full rich payload; only the reported
// tier differs from premium.
describe('computeRecap is tier-agnostic (recaps are free)', () => {
  const free = computeRecap(YEAR_FACTS, 'year', '2025', 'free');
  const premium = computeRecap(YEAR_FACTS, 'year', '2025', 'premium');

  test('free recap reports tier free but keeps every rich stat', () => {
    expect(free.tier).toBe('free');
    expect(free.state).toBe('ready');
    expect(free.receiptsScanned).toBe(5);
    expect(free.totalSpend).toBe(2400);
    expect(free.topStore).not.toBeNull();
    expect(free.topProducts).not.toBeNull();
    expect(free.savings).not.toBeNull();
    expect(free.inflationPct).not.toBeNull();
    expect(free.movers).not.toBeNull();
    expect(free.delights).not.toBeNull();
  });

  test('free and premium recaps are identical except for the reported tier', () => {
    expect({ ...premium, tier: 'free' }).toEqual(free);
  });
});

describe('computeRecap - month (premium)', () => {
  const MONTH_FACTS: InsightFact[] = [
    // pre-May history for the mover baseline
    f({
      prod: 'milk',
      name: 'Milk',
      date: '2025-03-01',
      price: 300,
      rcptId: 'p1',
    }),
    f({
      prod: 'milk',
      name: 'Milk',
      date: '2025-04-01',
      price: 310,
      rcptId: 'p2',
    }),
    // May
    f({
      prod: 'milk',
      name: 'Milk',
      date: '2025-05-05',
      price: 360,
      merchant: 'Kroger',
      rcptId: 'm1',
    }),
    f({
      prod: 'eggs',
      name: 'Eggs',
      date: '2025-05-05',
      price: 250,
      merchant: 'Kroger',
      rcptId: 'm1',
    }),
    f({
      prod: 'milk',
      name: 'Milk',
      date: '2025-05-12',
      price: 340,
      merchant: 'Kroger',
      rcptId: 'm2',
    }),
    f({
      prod: 'bread',
      name: 'Bread',
      date: '2025-05-12',
      price: 200,
      merchant: 'Kroger',
      rcptId: 'm2',
    }),
    f({
      prod: 'milk',
      name: 'Milk',
      date: '2025-05-20',
      price: 380,
      merchant: 'Walmart',
      rcptId: 'm3',
    }),
  ];
  const r = computeRecap(MONTH_FACTS, 'month', '2025-05', 'premium');

  test('counters cover only the month', () => {
    expect(r.state).toBe('ready');
    expect(r.receiptsScanned).toBe(3);
    expect(r.itemsBought).toBe(5);
    expect(r.totalSpend).toBe(1530);
    expect(r.storesVisited).toBe(2);
  });

  test('inflation is null for a single month (no baseline to move from)', () => {
    expect(r.inflationPct).toBeNull();
  });

  test('movers use all pre-month history as the baseline', () => {
    // milk: pre-month median 305 ([300,310]), May median 360 -> +18%
    expect(r.movers![0]).toEqual({
      prod: 'milk',
      name: 'Milk',
      pct: 18,
      current: 360,
      baseline: 305,
    });
  });

  test('month delights exclude the year-only ones', () => {
    const kinds = r.delights!.map((d) => d.kind).sort();
    expect(kinds).toEqual(['biggest-haul', 'most-bought']);
    expect(r.delights!.find((d) => d.kind === 'biggest-haul')!.value).toBe(610);
  });
});

describe('computeRecap - sparse + empty', () => {
  test('fewer than the minimum receipts degrades to sparse', () => {
    const r = computeRecap(
      [
        f({ prod: 'milk', date: '2025-05-01', price: 300, rcptId: 's1' }),
        f({ prod: 'eggs', date: '2025-05-02', price: 250, rcptId: 's2' }),
      ],
      'month',
      '2025-05',
      'premium',
    );
    expect(r.state).toBe('sparse'); // 2 < RECAP_MIN_RECEIPTS (3)
    expect(r.receiptsScanned).toBe(2);
  });

  test('no eligible receipts in the period is empty', () => {
    const r = computeRecap(YEAR_FACTS, 'year', '2030', 'premium');
    expect(r.state).toBe('empty');
    expect(r.receiptsScanned).toBe(0);
    expect(r.topStore).toBeNull();
    expect(r.topProducts).toEqual([]);
    expect(r.movers).toEqual([]);
  });
});
