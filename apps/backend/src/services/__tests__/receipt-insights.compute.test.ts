/**
 * Pure insight computation tests (receipt Plan 2, Phase 2.0a).
 *
 * Fixtures with hand-computed answers for every insight, plus the
 * shrinkflation must-not-fire matrix (a false accusation is worse than a
 * missed one) and the sparse/empty baselines.
 */

import { describe, test, expect } from 'bun:test';
import {
  effectivePrice,
  computeInflation,
  computePriceWatch,
  computeShrinkflation,
  computeStoreShowdown,
  computeSavings,
  computeTopProducts,
  computeProductDetail,
  buildDashboard,
  type InsightFact,
} from '../receipt-insights.compute';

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

describe('effectivePrice precedence', () => {
  test('parsed unit price wins', () => {
    expect(effectivePrice({ unitPrice: 50, total: 200, qty: 4 })).toBe(50);
  });
  test('falls back to total/qty (rounded)', () => {
    expect(effectivePrice({ total: 200, qty: 4 })).toBe(50);
    expect(effectivePrice({ total: 201, qty: 4 })).toBe(50);
    expect(effectivePrice({ total: 203, qty: 4 })).toBe(51);
  });
  test('falls back to total when no qty', () => {
    expect(effectivePrice({ total: 199 })).toBe(199);
  });
  test('zero/negative unit price is ignored', () => {
    expect(effectivePrice({ unitPrice: 0, total: 200, qty: 4 })).toBe(50);
  });
});

describe('computeInflation', () => {
  test('single product across two months yields the price relative', () => {
    const r = computeInflation([
      f({ prod: 'A', date: '2026-01-10', price: 100 }),
      f({ prod: 'A', date: '2026-06-10', price: 120 }),
    ]);
    expect(r.state).toBe('ready');
    expect(r.headlinePct).toBe(20);
    expect(r.series).toHaveLength(2);
    expect(r.series[0].value).toBe(100);
    expect(r.series[1].value).toBe(120);
    expect(r.basis.products).toBe(1);
    expect(r.basis.months).toBe(2);
    expect(r.basis.conf).toBe('low');
    expect(r.basis.hint).toContain('scan 6 more');
  });

  test('spend share weights the index toward the bigger-spend product', () => {
    const r = computeInflation([
      f({ prod: 'A', date: '2026-01-10', price: 100, total: 100 }),
      f({ prod: 'A', date: '2026-06-10', price: 120, total: 120 }),
      f({ prod: 'B', date: '2026-01-10', price: 100, total: 300 }),
      f({ prod: 'B', date: '2026-06-10', price: 110, total: 330 }),
    ]);
    // Jun = 100 * (220*1.2 + 630*1.1) / 850 = 112.6
    expect(r.headlinePct).toBe(12.6);
    expect(r.series[r.series.length - 1].value).toBe(112.6);
  });

  test('empty when there are no priced facts', () => {
    const r = computeInflation([]);
    expect(r.state).toBe('empty');
    expect(r.headlinePct).toBeNull();
    expect(r.basis.receipts).toBe(0);
  });

  test('sparse when no product has two months of history', () => {
    const r = computeInflation([
      f({ prod: 'A', date: '2026-01-10', price: 100 }),
      f({ prod: 'B', date: '2026-01-12', price: 200 }),
    ]);
    expect(r.state).toBe('sparse');
    expect(r.headlinePct).toBeNull();
    expect(r.basis.products).toBe(0);
  });
});

describe('computePriceWatch', () => {
  test('per-product current/baseline %, best price, and biggest-mover sort', () => {
    const items = computePriceWatch([
      // A: Jan median 300, Feb median 350 -> +16.7%
      f({ prod: 'A', date: '2026-01-05', price: 300, merchant: 'Kroger' }),
      f({ prod: 'A', date: '2026-02-05', price: 360, merchant: 'Walmart' }),
      f({ prod: 'A', date: '2026-02-20', price: 340, merchant: 'Kroger' }),
      // B: Jan 200, Feb 210 -> +5%
      f({ prod: 'B', date: '2026-01-05', price: 200, merchant: 'Kroger' }),
      f({ prod: 'B', date: '2026-02-05', price: 210, merchant: 'Kroger' }),
      // C: single purchase, excluded
      f({ prod: 'C', date: '2026-01-05', price: 999, merchant: 'Kroger' }),
    ]);
    expect(items.map((i) => i.prod)).toEqual(['A', 'B']); // biggest mover first
    const a = items[0];
    expect(a.current).toBe(350);
    expect(a.pct).toBe(16.7);
    expect(a.best).toBe(300);
    expect(a.bestStore).toBe('Kroger');
    expect(a.bestDate).toBe('2026-01-05');
    expect(a.count).toBe(3);
    expect(a.spark).toHaveLength(2);
  });
});

describe('computeShrinkflation', () => {
  test('fires when the package shrank and per-unit cost rose', () => {
    const alerts = computeShrinkflation([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        price: 600,
        total: 384,
        qty: 64,
        unit: 'oz',
        merchant: 'Mart',
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        price: 651,
        total: 384,
        qty: 59,
        unit: 'oz',
        merchant: 'Mart',
      }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      prod: 'OJ',
      store: 'Mart',
      oldSize: 64,
      newSize: 59,
      unit: 'oz',
      unitCostPct: 8.5, // (384/59 - 384/64) / (384/64) * 100
      since: '2026-04-10',
    });
  });

  test('count-unit packs shrink too (12 pk -> 10 pk, same price)', () => {
    const alerts = computeShrinkflation([
      f({
        prod: 'TP',
        date: '2026-01-10',
        price: 50,
        total: 600,
        qty: 12,
        unit: 'pack',
        merchant: 'Mart',
      }),
      f({
        prod: 'TP',
        date: '2026-05-10',
        price: 60,
        total: 600,
        qty: 10,
        unit: 'pk',
        merchant: 'Mart',
      }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].unit).toBe('pk');
    expect(alerts[0].unitCostPct).toBe(20);
  });

  test.each([
    ['size increased', [{ qty: 59 }, { qty: 64 }]],
    ['size unchanged', [{ qty: 64 }, { qty: 64 }]],
    ['shrink below threshold', [{ qty: 64 }, { qty: 63 }]],
  ])('does not fire when %s', (_label, sizes) => {
    const alerts = computeShrinkflation([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        price: 600,
        total: 384,
        qty: sizes[0].qty,
        unit: 'oz',
        merchant: 'Mart',
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        price: 600,
        total: 384,
        qty: sizes[1].qty,
        unit: 'oz',
        merchant: 'Mart',
      }),
    ]);
    expect(alerts).toHaveLength(0);
  });

  test('does not fire when per-unit cost fell despite the shrink', () => {
    const alerts = computeShrinkflation([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        price: 600,
        total: 384,
        qty: 64,
        unit: 'oz',
        merchant: 'Mart',
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        price: 500,
        total: 300,
        qty: 59,
        unit: 'oz',
        merchant: 'Mart',
      }),
    ]);
    expect(alerts).toHaveLength(0);
  });

  test('excludes user-corrected, missing-size, unrecognized-unit, and cross-store pairs', () => {
    // corrected row + a clean shrink at a DIFFERENT store: neither should fire
    expect(
      computeShrinkflation([
        f({
          prod: 'OJ',
          date: '2026-01-10',
          price: 600,
          total: 384,
          qty: 64,
          unit: 'oz',
          merchant: 'Mart',
          corrected: true,
        }),
        f({
          prod: 'OJ',
          date: '2026-04-10',
          price: 651,
          total: 384,
          qty: 59,
          unit: 'oz',
          merchant: 'Mart',
          corrected: true,
        }),
      ]),
    ).toHaveLength(0);
    // missing qty / missing unit
    expect(
      computeShrinkflation([
        f({
          prod: 'OJ',
          date: '2026-01-10',
          price: 600,
          total: 384,
          qty: null,
          unit: 'oz',
          merchant: 'Mart',
        }),
        f({
          prod: 'OJ',
          date: '2026-04-10',
          price: 651,
          total: 384,
          qty: 59,
          unit: null,
          merchant: 'Mart',
        }),
      ]),
    ).toHaveLength(0);
    // unrecognized unit
    expect(
      computeShrinkflation([
        f({
          prod: 'OJ',
          date: '2026-01-10',
          price: 600,
          total: 384,
          qty: 64,
          unit: 'blobs',
          merchant: 'Mart',
        }),
        f({
          prod: 'OJ',
          date: '2026-04-10',
          price: 651,
          total: 384,
          qty: 59,
          unit: 'blobs',
          merchant: 'Mart',
        }),
      ]),
    ).toHaveLength(0);
    // different merchants: each store sees a single data point
    expect(
      computeShrinkflation([
        f({
          prod: 'OJ',
          date: '2026-01-10',
          price: 600,
          total: 384,
          qty: 64,
          unit: 'oz',
          merchant: 'StoreA',
        }),
        f({
          prod: 'OJ',
          date: '2026-04-10',
          price: 651,
          total: 384,
          qty: 59,
          unit: 'oz',
          merchant: 'StoreB',
        }),
      ]),
    ).toHaveLength(0);
  });
});

describe('computeStoreShowdown', () => {
  const basketAcrossTwoStores = (): InsightFact[] => [
    // Kroger is the most-shopped (7 purchases); Walmart is cheaper on the basket
    f({ prod: 'A', date: '2026-01-01', price: 300, merchant: 'Kroger' }),
    f({ prod: 'A', date: '2026-01-08', price: 300, merchant: 'Kroger' }),
    f({ prod: 'A', date: '2026-01-15', price: 300, merchant: 'Kroger' }),
    f({ prod: 'A', date: '2026-01-02', price: 280, merchant: 'Walmart' }),
    f({ prod: 'A', date: '2026-01-09', price: 280, merchant: 'Walmart' }),
    f({ prod: 'B', date: '2026-01-01', price: 500, merchant: 'Kroger' }),
    f({ prod: 'B', date: '2026-01-08', price: 500, merchant: 'Kroger' }),
    f({ prod: 'B', date: '2026-01-02', price: 520, merchant: 'Walmart' }),
    f({ prod: 'B', date: '2026-01-09', price: 520, merchant: 'Walmart' }),
    f({ prod: 'C', date: '2026-01-01', price: 200, merchant: 'Kroger' }),
    f({ prod: 'C', date: '2026-01-08', price: 200, merchant: 'Kroger' }),
    f({ prod: 'C', date: '2026-01-02', price: 180, merchant: 'Walmart' }),
    f({ prod: 'C', date: '2026-01-09', price: 180, merchant: 'Walmart' }),
  ];

  test('prices the common basket head-to-head, cheapest first', () => {
    const r = computeStoreShowdown(basketAcrossTwoStores());
    expect(r.state).toBe('ready');
    expect(r.basketSize).toBe(3);
    expect(r.comparedCount).toBe(3);
    expect(r.cheapest).toBe('Walmart'); // 280+520+180 = 980
    expect(r.mostShopped).toBe('Kroger'); // 300+500+200 = 1000, 7 trips
    expect(r.savedPerBasket).toBe(20);
    expect(r.stores[0]).toMatchObject({ store: 'Walmart', total: 980 });
    expect(r.stores[1]).toMatchObject({ store: 'Kroger', total: 1000 });
  });

  test('sparse when there is only one store', () => {
    const r = computeStoreShowdown([
      f({ prod: 'A', date: '2026-01-01', price: 300, merchant: 'Kroger' }),
      f({ prod: 'A', date: '2026-01-08', price: 300, merchant: 'Kroger' }),
    ]);
    expect(r.state).toBe('sparse');
  });
});

describe('computeSavings', () => {
  test('sums purchases below the per-product median', () => {
    const r = computeSavings([
      f({ prod: 'A', date: '2026-01-01', price: 100 }),
      f({ prod: 'A', date: '2026-01-02', price: 100 }),
      f({ prod: 'A', date: '2026-01-03', price: 200 }),
      f({ prod: 'A', date: '2026-01-04', price: 200 }),
    ]);
    // median 150; the two 100s save 50 each
    expect(r.total).toBe(100);
    expect(r.count).toBe(2);
    expect(r.products[0]).toMatchObject({ prod: 'A', saved: 100, count: 2 });
  });

  test('no savings when every purchase is at the median', () => {
    const r = computeSavings([
      f({ prod: 'A', date: '2026-01-01', price: 150 }),
      f({ prod: 'A', date: '2026-01-02', price: 150 }),
    ]);
    expect(r.total).toBe(0);
    expect(r.count).toBe(0);
  });

  test('uses a per-unit basis: median and gap are per unit, scaled by units', () => {
    // Two single-unit purchases (240, 200) and one 4-unit purchase at 150/unit.
    // The per-unit median is 200; the 4-unit line is 50/unit cheaper, so the
    // line saves 50 x 4 = 200. Pins the documented per-unit basis (no mixing).
    const r = computeSavings([
      f({ prod: 'A', date: '2026-01-01', price: 240 }),
      f({ prod: 'A', date: '2026-01-02', price: 200 }),
      f({ prod: 'A', date: '2026-01-03', price: 150, qty: 4, total: 600 }),
    ]);
    expect(r.total).toBe(200);
    expect(r.count).toBe(1);
    expect(r.products[0]).toMatchObject({ prod: 'A', saved: 200 });
  });
});

describe('computeTopProducts', () => {
  test('ranks by total spend', () => {
    const r = computeTopProducts([
      f({ prod: 'A', date: '2026-01-01', price: 100, total: 100 }),
      f({ prod: 'A', date: '2026-01-02', price: 200, total: 200 }),
      f({ prod: 'B', date: '2026-01-01', price: 1000, total: 1000 }),
    ]);
    expect(r.map((p) => p.prod)).toEqual(['B', 'A']);
    expect(r[0]).toMatchObject({ prod: 'B', total: 1000, count: 1 });
    expect(r[1]).toMatchObject({ prod: 'A', total: 300, count: 2 });
  });
});

describe('computeProductDetail', () => {
  test('price points, per-store averages, and best-price memory', () => {
    const r = computeProductDetail([
      f({ prod: 'A', date: '2026-01-10', price: 300, merchant: 'Kroger' }),
      f({ prod: 'A', date: '2026-02-10', price: 280, merchant: 'Walmart' }),
      f({ prod: 'A', date: '2026-03-10', price: 320, merchant: 'Kroger' }),
    ])!;
    expect(r.count).toBe(3);
    expect(r.latest).toBe(320);
    expect(r.best).toBe(280);
    expect(r.bestStore).toBe('Walmart');
    expect(r.bestDate).toBe('2026-02-10');
    expect(r.points).toHaveLength(3);
    expect(r.stores[0]).toMatchObject({ store: 'Walmart', avg: 280, count: 1 });
    expect(r.stores[1]).toMatchObject({ store: 'Kroger', avg: 310, count: 2 });
  });

  test('size history feeds the shrinkflation timeline', () => {
    const r = computeProductDetail([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        price: 600,
        total: 384,
        qty: 64,
        unit: 'oz',
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        price: 651,
        total: 384,
        qty: 59,
        unit: 'oz',
      }),
    ])!;
    expect(r.sizes).toEqual([
      { date: '2026-01-10', qty: 64, unit: 'oz', unitPrice: 6 },
      { date: '2026-04-10', qty: 59, unit: 'oz', unitPrice: 7 },
    ]);
  });

  test('null when there are no priced facts', () => {
    expect(computeProductDetail([])).toBeNull();
  });
});

// Plan 2 decision 10: personal analytics ("My Receipts") are FREE for everyone.
// buildDashboard computes every card regardless of tier; `tier` is retained in
// the payload only as a conversion-telemetry signal, never as a gate.
describe('buildDashboard is tier-agnostic (analytics are free)', () => {
  const facts = [
    f({ prod: 'A', date: '2026-01-10', price: 100 }),
    f({ prod: 'A', date: '2026-06-10', price: 120 }),
  ];

  test('free viewers get every card, with tier reported as free', () => {
    const d = buildDashboard(facts, 'free');
    expect(d.tier).toBe('free');
    expect(d.hasReceipts).toBe(true);
    expect(d.inflation.state).toBe('ready');
    expect(d.priceWatch).not.toBeNull();
    expect(d.shrinkflation).not.toBeNull();
    expect(d.storeShowdown).not.toBeNull();
    expect(d.savings).not.toBeNull();
    expect(d.topProducts).not.toBeNull();
  });

  test('premium viewers get the identical card set, tier reported as premium', () => {
    const free = buildDashboard(facts, 'free');
    const premium = buildDashboard(facts, 'premium');
    expect(premium.tier).toBe('premium');
    // Same data either way - only the reported tier differs.
    expect({ ...premium, tier: 'free' }).toEqual(free);
  });

  test('empty for a viewer with no receipts', () => {
    const d = buildDashboard([], 'free');
    expect(d.hasReceipts).toBe(false);
    expect(d.inflation.state).toBe('empty');
  });
});

describe('edge cases', () => {
  test('dominant currency wins ties go to the most common', () => {
    const r = computeInflation([
      f({ prod: 'A', date: '2026-01-01', price: 100, cur: 'EUR' }),
      f({ prod: 'A', date: '2026-02-01', price: 110, cur: 'EUR' }),
      f({ prod: 'B', date: '2026-01-01', price: 100, cur: 'USD' }),
    ]);
    expect(r.cur).toBe('EUR');
  });

  test('non-positive prices are excluded from price watch', () => {
    // Only one priced purchase remains, so the product drops below the repeat
    // threshold and does not appear.
    const items = computePriceWatch([
      f({ prod: 'A', date: '2026-01-01', price: 0 }),
      f({ prod: 'A', date: '2026-02-01', price: 100 }),
    ]);
    expect(items).toHaveLength(0);
  });

  test('best price ties break to the most recent purchase', () => {
    const items = computePriceWatch([
      f({ prod: 'A', date: '2026-01-01', price: 100, merchant: 'First' }),
      f({ prod: 'A', date: '2026-02-01', price: 100, merchant: 'Later' }),
    ]);
    expect(items[0].best).toBe(100);
    expect(items[0].bestStore).toBe('Later');
    expect(items[0].bestDate).toBe('2026-02-01');
    expect(items[0].pct).toBe(0);
  });

  test('price watch sparkline is capped at the trailing 6 months', () => {
    const facts = Array.from({ length: 8 }, (_, i) =>
      f({ prod: 'A', date: `2026-0${i + 1}-01`, price: 100 + i }),
    );
    // months 01..08 -> 8 distinct months; sparkline keeps the last 6
    const items = computePriceWatch(facts);
    expect(items[0].spark).toHaveLength(6);
  });

  test('shrinkflation normalizes unit aliases (ounce == oz)', () => {
    const alerts = computeShrinkflation([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        total: 384,
        qty: 64,
        unit: 'ounce',
        merchant: 'Mart',
        price: 600,
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        total: 384,
        qty: 59,
        unit: 'oz',
        merchant: 'Mart',
        price: 651,
      }),
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].unit).toBe('oz');
  });

  test('shrinkflation does not compare across different units', () => {
    const alerts = computeShrinkflation([
      f({
        prod: 'OJ',
        date: '2026-01-10',
        total: 384,
        qty: 64,
        unit: 'oz',
        merchant: 'Mart',
        price: 600,
      }),
      f({
        prod: 'OJ',
        date: '2026-04-10',
        total: 384,
        qty: 59,
        unit: 'ml',
        merchant: 'Mart',
        price: 651,
      }),
    ]);
    expect(alerts).toHaveLength(0);
  });

  test('store showdown is sparse when the two stores share fewer than two products', () => {
    const r = computeStoreShowdown([
      f({ prod: 'A', date: '2026-01-01', price: 100, merchant: 'X' }),
      f({ prod: 'A', date: '2026-01-08', price: 100, merchant: 'X' }),
      f({ prod: 'B', date: '2026-01-01', price: 200, merchant: 'X' }),
      f({ prod: 'B', date: '2026-01-08', price: 200, merchant: 'X' }),
      f({ prod: 'A', date: '2026-01-02', price: 90, merchant: 'Y' }),
      f({ prod: 'A', date: '2026-01-09', price: 90, merchant: 'Y' }),
      f({ prod: 'C', date: '2026-01-02', price: 50, merchant: 'Y' }),
      f({ prod: 'C', date: '2026-01-09', price: 50, merchant: 'Y' }),
    ]);
    // X has {A,B}, Y has {A,C}; common = {A} (1 < 2)
    expect(r.state).toBe('sparse');
    expect(r.comparedCount).toBe(1);
  });

  test('store showdown prices every store that covers the common basket', () => {
    const facts = ['X', 'Y', 'Z'].flatMap((store, si) =>
      ['A', 'B'].flatMap((prod) => [
        f({ prod, date: '2026-01-01', price: 100 + si * 10, merchant: store }),
        f({ prod, date: '2026-01-08', price: 100 + si * 10, merchant: store }),
      ]),
    );
    const r = computeStoreShowdown(facts);
    expect(r.state).toBe('ready');
    expect(r.comparedCount).toBe(2);
    expect(r.stores).toHaveLength(3); // all three cover {A,B}
    expect(r.cheapest).toBe('X'); // cheapest basket
  });

  test('savings weights below-median purchases by quantity', () => {
    const r = computeSavings([
      f({ prod: 'A', date: '2026-01-01', price: 100, qty: 3 }),
      f({ prod: 'A', date: '2026-02-01', price: 200 }),
    ]);
    // median 150; the 100 purchase saved (150-100) * 3 units = 150
    expect(r.total).toBe(150);
    expect(r.count).toBe(1);
  });

  test('product detail handles a single purchase (no trend line)', () => {
    const r = computeProductDetail([
      f({ prod: 'A', date: '2026-01-01', price: 100, merchant: 'X' }),
    ])!;
    expect(r.count).toBe(1);
    expect(r.latest).toBe(100);
    expect(r.best).toBe(100);
    expect(r.points).toHaveLength(1);
    expect(r.stores).toHaveLength(1);
  });

  test('inflation renormalizes weights across products with staggered months', () => {
    const r = computeInflation([
      f({ prod: 'A', date: '2026-01-01', price: 100, total: 100 }),
      f({ prod: 'A', date: '2026-03-01', price: 120, total: 120 }),
      f({ prod: 'B', date: '2026-02-01', price: 200, total: 200 }),
      f({ prod: 'B', date: '2026-03-01', price: 220, total: 220 }),
    ]);
    // Mar = 100 * (220*1.2 + 420*1.1) / 640 = 113.4
    expect(r.state).toBe('ready');
    expect(r.series).toHaveLength(3); // Jan, Feb, Mar
    expect(r.headlinePct).toBe(13.4);
  });

  test('store showdown reports zero savings when the most-shopped store is cheapest', () => {
    const facts = [
      // X is most-shopped (6) and cheapest (basket 200)
      ...[1, 2, 3].flatMap((d) => [
        f({ prod: 'A', date: `2026-01-0${d}`, price: 100, merchant: 'X' }),
        f({ prod: 'B', date: `2026-01-0${d}`, price: 100, merchant: 'X' }),
      ]),
      // Y is pricier (basket 300) and shopped less
      ...[1, 2].flatMap((d) => [
        f({ prod: 'A', date: `2026-02-0${d}`, price: 150, merchant: 'Y' }),
        f({ prod: 'B', date: `2026-02-0${d}`, price: 150, merchant: 'Y' }),
      ]),
    ];
    const r = computeStoreShowdown(facts);
    expect(r.state).toBe('ready');
    expect(r.cheapest).toBe('X');
    expect(r.mostShopped).toBe('X');
    expect(r.savedPerBasket).toBe(0);
  });
});
