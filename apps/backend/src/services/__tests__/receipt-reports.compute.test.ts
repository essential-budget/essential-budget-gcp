/**
 * Fixture tests for the receipt report engine (reports rebuild). These pin
 * the correctness properties the old engine violated:
 * - price bases never mix (a 2-gal purchase equals a 1-gal purchase's rate);
 * - trends require floors and windows, else 'building';
 * - spending allocates exactly what was paid;
 * - savings come from observed quantities, never extrapolated from a
 *   too-short window.
 */

import { describe, test, expect } from 'bun:test';
import {
  buildPricedProducts,
  computeOverview,
  computeSpending,
  computePrices,
  computePriceDetail,
  PRICES_MAX_PRODUCTS,
  computeStores,
  productTrend,
  allocateExactly,
  median,
  dominantCurrency,
  type ReportFacts,
  type ReportReceipt,
  type ReportLine,
} from '../receipt-reports.compute';

const NOW = '2026-07-24';

let nextId = 0;
function receipt(
  overrides: Partial<ReportReceipt> & { date: string },
): ReportReceipt {
  nextId += 1;
  return {
    id: `r${nextId}`,
    merchant: 'kroger',
    merchantDisplay: 'Kroger',
    totalCents: 5000,
    cur: 'USD',
    ...overrides,
  };
}

function line(rcptId: string, overrides: Partial<ReportLine> = {}): ReportLine {
  return {
    rcptId,
    prod: 'milk',
    name: 'Whole Milk',
    qty: 1,
    unit: 'gal',
    unitPriceCents: null,
    totalCents: 349,
    isDiscount: false,
    ...overrides,
  };
}

function factsOf(receipts: ReportReceipt[], lines: ReportLine[]): ReportFacts {
  return { receipts, lines };
}

describe('buildPricedProducts', () => {
  test('a 1-gal and a 2-gal purchase produce the same rate (the old 2x bug)', () => {
    const r1 = receipt({ date: '2026-06-01' });
    const r2 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2],
      [
        line(r1.id, { qty: 1, totalCents: 349 }),
        line(r2.id, { qty: 2, totalCents: 698 }),
      ],
    );
    const products = buildPricedProducts(facts);
    const milk = products.get('milk')!;
    expect(milk.basis).toEqual({ kind: 'measure', unitClass: 'volume' });
    expect(milk.purchases).toHaveLength(2);
    expect(milk.purchases[0].rate).toBeCloseTo(milk.purchases[1].rate);
    expect(milk.displayUnit.label).toBe('gal');
  });

  test('package-priced lines never pollute a measure-basis series', () => {
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const r3 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2, r3],
      [
        line(r1.id),
        line(r2.id),
        // A 4-pack with no recognized unit: the old engine treated 1396 as a
        // "unit price" and doubled the median.
        line(r3.id, { qty: null, unit: null, totalCents: 1396 }),
      ],
    );
    const milk = buildPricedProducts(facts).get('milk')!;
    expect(milk.purchases).toHaveLength(2);
    expect(milk.coveragePct).toBe(67);
    expect(milk.spendCentsAll).toBe(349 + 349 + 1396); // spend counts money
  });

  test('discounts and the other catch-all never become products', () => {
    const r1 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1],
      [
        line(r1.id, { prod: 'other' }),
        line(r1.id, { isDiscount: true, totalCents: 100 }),
      ],
    );
    expect(buildPricedProducts(facts).size).toBe(0);
  });
});

describe('productTrend', () => {
  function milkAcross(dates: string[]): ReportFacts {
    const receipts = dates.map((date) => receipt({ date }));
    const lines = receipts.map((r) => line(r.id));
    return factsOf(receipts, lines);
  }

  test('two purchases never ship a percentage (the +40% from 2 scans bug)', () => {
    const products = buildPricedProducts(
      milkAcross(['2026-06-01', '2026-07-01']),
    );
    const trend = productTrend(products.get('milk')!, NOW);
    expect(trend.state).toBe('building');
    expect(trend.pct).toBeNull();
  });

  test('ships an anchored recent-vs-baseline pct past the floors', () => {
    const receipts: ReportReceipt[] = [];
    const lines: ReportLine[] = [];
    // Baseline: 4 purchases at $3.00/gal well before the recent window.
    for (const date of [
      '2025-09-01',
      '2025-11-01',
      '2026-01-10',
      '2026-03-01',
    ]) {
      const r = receipt({ date });
      receipts.push(r);
      lines.push(line(r.id, { totalCents: 300 }));
    }
    // Recent (within 90 days of NOW): 2 purchases at $3.30/gal.
    for (const date of ['2026-06-20', '2026-07-10']) {
      const r = receipt({ date });
      receipts.push(r);
      lines.push(line(r.id, { totalCents: 330 }));
    }
    const products = buildPricedProducts(factsOf(receipts, lines));
    const trend = productTrend(products.get('milk')!, NOW);
    expect(trend.state).toBe('ready');
    expect(trend.pct).toBeCloseTo(10, 0);
  });
});

describe('computeSpending', () => {
  test('department stacks sum exactly to the paid receipt total', () => {
    const r1 = receipt({ date: '2026-07-02', totalCents: 1000 });
    const facts = factsOf(
      [r1],
      [
        line(r1.id, { prod: 'milk', totalCents: 333 }),
        line(r1.id, { prod: 'bread', totalCents: 333 }),
        line(r1.id, { prod: 'chicken', totalCents: 333 }),
      ],
    );
    const report = computeSpending(facts, 'USD');
    const month = report.months[0];
    const allocated = Object.values(month.byDepartment).reduce(
      (s, v) => s + v,
      0,
    );
    expect(allocated).toBe(1000); // includes tax, exact via largest remainder
    expect(month.totalCents).toBe(1000);
    expect(Object.keys(month.byDepartment).sort()).toEqual([
      'bakery-grains',
      'dairy-eggs',
      'meat-seafood',
    ]);
  });

  test('a lineless receipt still counts, in Everything else', () => {
    const r1 = receipt({ date: '2026-07-02', totalCents: 777 });
    const report = computeSpending(factsOf([r1], []), 'USD');
    expect(report.months[0].byDepartment.other).toBe(777);
  });

  test('stores split by receipt totals', () => {
    const r1 = receipt({ date: '2026-07-02', totalCents: 600 });
    const r2 = receipt({
      date: '2026-07-03',
      totalCents: 400,
      merchant: 'walmart',
      merchantDisplay: 'Walmart',
    });
    const report = computeSpending(factsOf([r1, r2], []), 'USD');
    expect(report.months[0].byStore).toEqual({ Kroger: 600, Walmart: 400 });
    expect(report.stores[0]).toEqual({
      key: 'Kroger',
      label: 'Kroger',
      totalCents: 600,
    });
  });
});

describe('computePrices', () => {
  test('sorts by trailing spend and remembers the best price with its store', () => {
    const receipts: ReportReceipt[] = [];
    const lines: ReportLine[] = [];
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({
      date: '2026-06-01',
      merchant: 'walmart',
      merchantDisplay: 'Walmart',
    });
    receipts.push(r1, r2);
    lines.push(
      line(r1.id, { totalCents: 349 }),
      line(r2.id, { totalCents: 280 }),
      line(r1.id, {
        prod: 'eggs',
        name: 'Eggs',
        qty: 12,
        unit: 'ct',
        totalCents: 360,
      }),
      line(r2.id, {
        prod: 'eggs',
        name: 'Eggs',
        qty: 12,
        unit: 'ct',
        totalCents: 300,
      }),
    );
    const facts = factsOf(receipts, lines);
    const report = computePrices(facts, buildPricedProducts(facts), 'USD', NOW);
    expect(report.products.map((p) => p.prod)).toEqual(['eggs', 'milk']);
    const milk = report.products[1];
    expect(milk.best).toBeCloseTo(280);
    expect(milk.bestStore).toBe('Walmart');
    expect(milk.basis.displayUnit).toBe('gal');
    expect(milk.trend.state).toBe('building');
  });
});

describe('computePrices search + cap', () => {
  test('search filters product, display, and variant names before the cap', () => {
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const facts = factsOf(
      [r1, r2],
      [
        line(r1.id),
        line(r2.id),
        line(r1.id, { prod: 'eggs', name: 'GV Large Eggs', totalCents: 300 }),
        line(r2.id, { prod: 'eggs', name: 'Eggs Dozen', totalCents: 300 }),
      ],
    );
    const products = buildPricedProducts(facts);
    const byProduct = computePrices(facts, products, 'USD', NOW, 'egg');
    expect(byProduct.products.map((p) => p.prod)).toEqual(['eggs']);
    expect(byProduct.totalProducts).toBe(1);
    // Variant receipt names match too ("GV" only appears in a variant).
    const byVariant = computePrices(facts, products, 'USD', NOW, 'gv large');
    expect(byVariant.products.map((p) => p.prod)).toEqual(['eggs']);
    // No match: empty list, honest zero.
    const none = computePrices(facts, products, 'USD', NOW, 'zzz');
    expect(none.products).toHaveLength(0);
    expect(none.totalProducts).toBe(0);
  });

  test('the list caps at PRICES_MAX_PRODUCTS; totalProducts reports the overflow', () => {
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const lines: ReportLine[] = [];
    for (let i = 0; i < 55; i++) {
      lines.push(
        line(r1.id, { prod: `prod-${i}`, name: `Prod ${i}`, totalCents: 100 }),
        line(r2.id, { prod: `prod-${i}`, name: `Prod ${i}`, totalCents: 100 }),
      );
    }
    const facts = factsOf([r1, r2], lines);
    const report = computePrices(facts, buildPricedProducts(facts), 'USD', NOW);
    expect(report.products).toHaveLength(PRICES_MAX_PRODUCTS);
    expect(report.totalProducts).toBe(55);
  });
});

describe('best purchase (one rule for the panel stat and the chart star)', () => {
  test('price ties break toward the LATEST purchase, on both surfaces', () => {
    // Three identical prices across three months: the shopper should be told
    // the price they can most plausibly still get, so the newest tie wins.
    const r1 = receipt({ date: '2026-04-01' });
    const r2 = receipt({ date: '2026-05-01' });
    const r3 = receipt({ date: '2026-06-01' });
    const facts = factsOf(
      [r1, r2, r3],
      [line(r1.id), line(r2.id), line(r3.id)],
    );
    const products = buildPricedProducts(facts);
    const report = computePrices(facts, products, 'USD', NOW);
    const milkSummary = report.products.find((p) => p.prod === 'milk')!;
    expect(milkSummary.bestDate).toBe('2026-06-01');

    const detail = computePriceDetail(products.get('milk')!, 'USD', null);
    expect(detail!.bestIdx).toBe(2);
    expect(detail!.points[detail!.bestIdx].date).toBe(milkSummary.bestDate);
  });

  test('the detail bestIdx tracks the variant filter, not the whole product', () => {
    const r1 = receipt({ date: '2026-06-01' });
    const r2 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2],
      [
        // Cheaper purchase under one receipt name, pricier under another.
        line(r1.id, { name: 'WHL MLK', totalCents: 280 }),
        line(r2.id, { name: 'Whole Milk', totalCents: 349 }),
      ],
    );
    const milk = buildPricedProducts(facts).get('milk')!;
    const filtered = computePriceDetail(milk, 'USD', null, 'Whole Milk');
    // Only the Whole Milk purchase remains; its single point is the best.
    expect(filtered!.points).toHaveLength(1);
    expect(filtered!.bestIdx).toBe(0);
  });
});

describe('computePriceDetail', () => {
  test('points are chronological and the community band converts to the display unit', () => {
    const r1 = receipt({ date: '2026-06-01' });
    const r2 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2],
      [line(r1.id), line(r2.id, { qty: 2, totalCents: 698 })],
    );
    const milk = buildPricedProducts(facts).get('milk')!;
    const detail = computePriceDetail(milk, 'USD', {
      level: 'S',
      weeks: [
        {
          week: '2026-07-06',
          median: 349 / 128,
          p25: 300 / 128,
          p75: 400 / 128,
        },
      ],
    });
    expect(detail!.points.map((p) => p.date)).toEqual([
      '2026-06-01',
      '2026-07-01',
    ]);
    expect(detail!.points[0].size).toBe('1 gal');
    // Band arrives per canonical fl oz; the detail displays per gallon.
    expect(detail!.community!.weeks[0].median).toBeCloseTo(349, 0);
    expect(detail!.community!.level).toBe('S');
  });

  test('a receipt-name variant filter restricts the series to that name', () => {
    const r1 = receipt({ date: '2026-06-01' });
    const r2 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2],
      [line(r1.id), line(r2.id, { name: 'WHL MLK GAL', totalCents: 355 })],
    );
    const milk = buildPricedProducts(facts).get('milk')!;
    const filtered = computePriceDetail(milk, 'USD', null, 'WHL MLK GAL');
    expect(filtered!.points.map((p) => p.date)).toEqual(['2026-07-01']);
    // Variants list on the summaries side carries both names with counts.
    const report = computePrices(facts, buildPricedProducts(facts), 'USD', NOW);
    expect(report.products[0].names).toEqual([
      { name: 'WHL MLK GAL', n: 1 },
      { name: 'Whole Milk', n: 1 },
    ]);
    // An unknown variant has no purchases: the detail is null, not empty.
    expect(computePriceDetail(milk, 'USD', null, 'NOPE')).toBeNull();
  });
});

/**
 * The product basis (D-123): the detail's `window` counts DISTINCT receipts
 * behind the selected product's own purchases. Receipts, purchases and
 * stores are three separate numbers, and none may stand in for another.
 */
describe('computePriceDetail product window', () => {
  const detailOf = (facts: ReportFacts, prod = 'milk', name?: string) =>
    computePriceDetail(
      buildPricedProducts(facts).get(prod)!,
      'USD',
      null,
      name ?? null,
    )!;

  test('two receipts at one store: 2 receipts, 1 store with 2 purchases', () => {
    const r1 = receipt({ date: '2026-06-01', merchantDisplay: 'Kroger' });
    const r2 = receipt({ date: '2026-07-01', merchantDisplay: 'Kroger' });
    const detail = detailOf(factsOf([r1, r2], [line(r1.id), line(r2.id)]));
    expect(detail.window).toEqual({
      receipts: 2,
      firstDate: '2026-06-01',
      lastDate: '2026-07-01',
    });
    // The store legend is ONE row: the receipt count is never reduced to it.
    expect(detail.stores).toHaveLength(1);
    expect(detail.stores[0].purchases).toBe(2);
    expect(detail.points).toHaveLength(2);
  });

  test('two receipts at different stores: 2 receipts and 2 stores', () => {
    const r1 = receipt({ date: '2026-06-01', merchantDisplay: 'Kroger' });
    const r2 = receipt({ date: '2026-07-01', merchantDisplay: 'Walmart' });
    const detail = detailOf(factsOf([r1, r2], [line(r1.id), line(r2.id)]));
    expect(detail.window.receipts).toBe(2);
    expect(detail.stores.map((s) => s.store).sort()).toEqual([
      'Kroger',
      'Walmart',
    ]);
  });

  test('three lines on one receipt: 1 receipt, 3 purchases, one date', () => {
    const r1 = receipt({ date: '2026-08-09' });
    const detail = detailOf(
      factsOf(
        [r1],
        [
          line(r1.id, { totalCents: 349 }),
          line(r1.id, { totalCents: 359 }),
          line(r1.id, { totalCents: 369 }),
        ],
      ),
    );
    expect(detail.points).toHaveLength(3);
    expect(detail.window).toEqual({
      receipts: 1,
      firstDate: '2026-08-09',
      lastDate: '2026-08-09',
    });
  });

  test("another product's receipt is outside the detail window but inside the list window", () => {
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const eggsOnly = receipt({ date: '2026-07-20' });
    const facts = factsOf(
      [r1, r2, eggsOnly],
      [
        line(r1.id),
        line(r2.id),
        line(eggsOnly.id, {
          prod: 'eggs',
          name: 'Eggs',
          qty: 12,
          unit: 'ct',
          totalCents: 250,
        }),
      ],
    );
    const detail = detailOf(facts);
    expect(detail.window).toEqual({
      receipts: 2,
      firstDate: '2026-05-01',
      lastDate: '2026-06-01',
    });
    const list = computePrices(facts, buildPricedProducts(facts), 'USD', NOW);
    expect(list.window).toEqual({
      receipts: 3,
      firstDate: '2026-05-01',
      lastDate: '2026-07-20',
    });
  });

  test('the variant filter narrows the window with the series', () => {
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const r3 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2, r3],
      [
        line(r1.id),
        line(r2.id, { name: 'WHL MLK GAL' }),
        line(r3.id, { name: 'WHL MLK GAL' }),
      ],
    );
    expect(detailOf(facts).window.receipts).toBe(3);
    const variant = detailOf(facts, 'milk', 'WHL MLK GAL');
    expect(variant.points).toHaveLength(2);
    expect(variant.window).toEqual({
      receipts: 2,
      firstDate: '2026-06-01',
      lastDate: '2026-07-01',
    });
  });

  test('a line off the dominant basis is not evidence for the series', () => {
    // Two gallon purchases and one package-priced line on its own receipt:
    // the package line is not a point, so its receipt is not in the window.
    const r1 = receipt({ date: '2026-05-01' });
    const r2 = receipt({ date: '2026-06-01' });
    const pkg = receipt({ date: '2026-07-01' });
    const detail = detailOf(
      factsOf(
        [r1, r2, pkg],
        [
          line(r1.id),
          line(r2.id),
          line(pkg.id, { qty: null, unit: null, totalCents: 400 }),
        ],
      ),
    );
    expect(detail.points).toHaveLength(2);
    expect(detail.window.receipts).toBe(2);
    expect(detail.window.lastDate).toBe('2026-06-01');
  });
});

describe('report windows count distinct receipts', () => {
  test('every list report counts each receipt once, however many lines it has', () => {
    const r1 = receipt({ date: '2026-06-01' });
    const r2 = receipt({ date: '2026-07-01' });
    const facts = factsOf(
      [r1, r2],
      [line(r1.id), line(r1.id), line(r1.id), line(r2.id)],
    );
    const expected = {
      receipts: 2,
      firstDate: '2026-06-01',
      lastDate: '2026-07-01',
    };
    const products = buildPricedProducts(facts);
    expect(computePrices(facts, products, 'USD', NOW).window).toEqual(expected);
    expect(computeSpending(facts, 'USD').window).toEqual(expected);
  });

  test('no receipts gives an empty window', () => {
    const facts = factsOf([], []);
    expect(
      computePrices(facts, buildPricedProducts(facts), 'USD', NOW).window,
    ).toEqual({ receipts: 0, firstDate: null, lastDate: null });
  });
});

describe('computeStores', () => {
  function twoStoreMilk(): ReportFacts {
    const receipts: ReportReceipt[] = [];
    const lines: ReportLine[] = [];
    // Kroger: 3 purchases at $3.40/gal over 5 months.
    for (const date of ['2026-02-01', '2026-04-01', '2026-06-01']) {
      const r = receipt({ date });
      receipts.push(r);
      lines.push(line(r.id, { totalCents: 340 }));
    }
    // Walmart: 2 purchases at $3.00/gal.
    for (const date of ['2026-03-01', '2026-05-01']) {
      const r = receipt({
        date,
        merchant: 'walmart',
        merchantDisplay: 'Walmart',
      });
      receipts.push(r);
      lines.push(line(r.id, { totalCents: 300 }));
    }
    return factsOf(receipts, lines);
  }

  test('finds the cheaper reliable store and estimates savings from observed quantities', () => {
    const facts = twoStoreMilk();
    const report = computeStores(
      facts,
      buildPricedProducts(facts),
      'USD',
      NOW,
      'off',
      null,
      null,
    );
    expect(report.rows).toHaveLength(1);
    const row = report.rows[0];
    expect(row.best!.source).toBe('Walmart');
    // 5 gallons observed over ~173 days -> ~10.5 gal/yr; typical 340 vs best
    // 300 -> roughly $4/yr. The exact figure matters less than the honesty
    // bounds: positive, and nowhere near the old 6x-extrapolated figures.
    expect(row.potentialCentsPerYear).toBeGreaterThan(200);
    expect(row.potentialCentsPerYear).toBeLessThan(800);
    expect(row.quantityLabel).toContain('gal/year');
    expect(report.summary.state).toBe('ready');
    expect(report.summary.mostShopped).toBe('Kroger');
  });

  test('a too-short observation window produces no estimate instead of a 6x extrapolation', () => {
    const receipts: ReportReceipt[] = [];
    const lines: ReportLine[] = [];
    for (const date of ['2026-07-18', '2026-07-20', '2026-07-22']) {
      const r = receipt({ date });
      receipts.push(r);
      lines.push(line(r.id, { totalCents: 340 }));
    }
    const r = receipt({
      date: '2026-07-21',
      merchant: 'walmart',
      merchantDisplay: 'Walmart',
    });
    receipts.push(r);
    lines.push(line(r.id, { totalCents: 300 }));
    lines.push(line(r.id, { totalCents: 300, rcptId: r.id }));
    const facts = factsOf(receipts, lines);
    const report = computeStores(
      facts,
      buildPricedProducts(facts),
      'USD',
      NOW,
      'off',
      null,
      null,
    );
    const row = report.rows[0];
    expect(row.potentialCentsPerYear).toBe(0);
    expect(row.quantityLabel).toBe('not enough history yet');
  });

  test('area median can be the best source when eligible', () => {
    const facts = twoStoreMilk();
    const report = computeStores(
      facts,
      buildPricedProducts(facts),
      'USD',
      NOW,
      'on',
      null,
      { level: 'C', byProd: new Map([['milk', 280 / 128]]) },
    );
    const row = report.rows[0];
    expect(row.areaMedian).toBeCloseTo(280, 0); // displayed per gallon
    expect(row.best!.source).toBe('area');
    expect(report.communityLevel).toBe('C');
  });
});

describe('computeOverview', () => {
  test('compares month-to-date like-for-like, never partial vs full month', () => {
    // NOW is July 24. June receipts: 1000 on the 10th (before the 24th) and
    // 5000 on the 28th (after). July: 1200 on the 5th.
    const facts = factsOf(
      [
        receipt({ date: '2026-06-10', totalCents: 1000 }),
        receipt({ date: '2026-06-28', totalCents: 5000 }),
        receipt({ date: '2026-07-05', totalCents: 1200 }),
      ],
      [],
    );
    const overview = computeOverview(
      facts,
      buildPricedProducts(facts),
      'USD',
      NOW,
      { state: 'building', centsPerYear: null, products: 0 },
    );
    // 1200 vs June-through-the-24th (1000) = +20%, NOT vs the full 6000.
    expect(overview.thisMonth.deltaPct).toBeCloseTo(20);
    expect(overview.months.map((m) => m.month)).toEqual(['2026-06', '2026-07']);
  });

  test('the price trend tile suppresses below the product floor', () => {
    const facts = factsOf(
      [receipt({ date: '2026-07-01' }), receipt({ date: '2026-06-01' })],
      [],
    );
    const overview = computeOverview(facts, new Map(), 'USD', NOW, {
      state: 'building',
      centsPerYear: null,
      products: 0,
    });
    expect(overview.priceTrend.state).toBe('building');
    expect(overview.priceTrend.pct).toBeNull();
    expect(overview.movers).toEqual([]);
  });
});

describe('area helpers', () => {
  test('taxonomyDisplayName sentence-cases canonical keys', async () => {
    const { taxonomyDisplayName } = await import('../receipt-reports.compute');
    expect(taxonomyDisplayName('milk')).toBe('Milk');
    expect(taxonomyDisplayName('peanut butter')).toBe('Peanut butter');
  });

  test('defaultDisplayUnitFor picks everyday grocery units', async () => {
    const { defaultDisplayUnitFor } = await import(
      '../receipt-reports.compute'
    );
    expect(defaultDisplayUnitFor('volume')).toEqual({
      label: 'gal',
      factor: 128,
    });
    expect(defaultDisplayUnitFor('weight')).toEqual({
      label: 'lb',
      factor: 16,
    });
    expect(defaultDisplayUnitFor('count')).toEqual({
      label: 'each',
      factor: 1,
    });
  });

  test('areaChangePct floors on week count and uses first vs latest', async () => {
    const { areaChangePct } = await import('../receipt-reports.compute');
    const weeks = [300, 305, 310, 330].map((median) => ({ median }));
    expect(areaChangePct(weeks, 4)).toBeCloseTo(10);
    expect(areaChangePct(weeks.slice(0, 3), 4)).toBeNull();
  });
});

describe('helpers', () => {
  test('allocateExactly distributes every cent', () => {
    const out = allocateExactly(
      100,
      new Map([
        ['a', 1],
        ['b', 1],
        ['c', 1],
      ]),
    );
    const sum = [...out.values()].reduce((s, v) => s + v, 0);
    expect(sum).toBe(100);
  });

  test('median interpolates evens without integer rounding', () => {
    expect(median([1, 2])).toBeCloseTo(1.5);
  });

  test('dominantCurrency picks the mode', () => {
    expect(
      dominantCurrency([
        receipt({ date: '2026-01-01', cur: 'USD' }),
        receipt({ date: '2026-01-02', cur: 'USD' }),
        receipt({ date: '2026-01-03', cur: 'EUR' }),
      ]),
    ).toBe('USD');
  });
});
