/**
 * Pure unit tests for the list store-comparison compute (shopping-list plan 7.2,
 * Phase 3). No database: crafted InsightFact[] in, ListStoreComparison out.
 */

import { describe, test, expect } from 'bun:test';
import { computeListStoreComparison } from '../shopping/store-comparison.compute';
import type { InsightFact } from '../receipt-insights.compute';

function fact(
  prod: string,
  merchant: string,
  effPrice: number,
  extra: Partial<InsightFact> = {},
): InsightFact {
  return {
    prod,
    name: prod,
    merchant,
    merchantDisplay: merchant,
    date: '2026-03-10',
    effPrice,
    total: effPrice,
    qty: 1,
    unit: 'ea',
    cur: 'USD',
    corrected: false,
    rcptId: `r-${prod}-${merchant}-${effPrice}`,
    ...extra,
  };
}

describe('computeListStoreComparison', () => {
  test('cheapest single store + per-item split over two stores', () => {
    const facts = [
      // Kroger: milk 300 (twice -> median 300), eggs 250
      fact('milk', 'Kroger', 300),
      fact('milk', 'Kroger', 300),
      fact('eggs', 'Kroger', 250),
      // Whole Foods: milk 400, eggs 200
      fact('milk', 'Whole Foods', 400),
      fact('eggs', 'Whole Foods', 200),
    ];

    const r = computeListStoreComparison(facts, ['milk', 'eggs']);

    expect(r.state).toBe('ready');
    expect(r.basketCount).toBe(2);
    expect(r.pricedCount).toBe(2);

    // Per-item cheapest: milk @ Kroger 300, eggs @ Whole Foods 200.
    const milk = r.perItem.find((p) => p.prod === 'milk')!;
    const eggs = r.perItem.find((p) => p.prod === 'eggs')!;
    expect(milk.store).toBe('Kroger');
    expect(milk.price).toBe(300);
    expect(eggs.store).toBe('Whole Foods');
    expect(eggs.price).toBe(200);
    expect(r.splitTotal).toBe(500);

    // One-stop: both cover 2 items; Kroger is cheaper (550 vs 600).
    expect(r.cheapestStore).toBe('Kroger');
    expect(r.cheapestStoreTotal).toBe(550);
    expect(r.cheapestStoreCoverage).toBe(2);
    // Save 50 by splitting (550 one-stop vs 500 split over the same 2 items).
    expect(r.savedBySplitting).toBe(50);

    // Stores sorted by total ascending.
    expect(r.stores.map((s) => s.store)).toEqual(['Kroger', 'Whole Foods']);
    expect(r.stores[0].total).toBe(550);
  });

  test('one store -> sparse (nothing to choose between), per-item still resolves', () => {
    const facts = [fact('milk', 'Kroger', 300), fact('eggs', 'Kroger', 250)];
    const r = computeListStoreComparison(facts, ['milk', 'eggs']);
    expect(r.state).toBe('sparse');
    expect(r.pricedCount).toBe(2);
    expect(r.cheapestStore).toBe('Kroger');
    expect(r.savedBySplitting).toBe(0); // no alternative store
  });

  test('basket product with no history is counted but unpriced', () => {
    const facts = [
      fact('milk', 'Kroger', 300),
      fact('milk', 'Whole Foods', 400),
    ];
    const r = computeListStoreComparison(facts, ['milk', 'caviar']);
    expect(r.basketCount).toBe(2);
    expect(r.pricedCount).toBe(1); // only milk has store prices
    expect(r.perItem.map((p) => p.prod)).toEqual(['milk']);
  });

  test('empty basket and no facts are sparse, never throwing', () => {
    expect(computeListStoreComparison([], []).state).toBe('sparse');
    expect(computeListStoreComparison([], ['milk']).pricedCount).toBe(0);
    expect(
      computeListStoreComparison([fact('milk', '', 300)], ['milk']).state,
    ).toBe('sparse'); // blank merchant excluded
  });

  test('ignores zero-priced facts and non-basket products', () => {
    const facts = [
      fact('milk', 'Kroger', 0), // zero price ignored
      fact('milk', 'Kroger', 300),
      fact('milk', 'Aldi', 280),
      fact('soda', 'Kroger', 150), // not in basket
    ];
    const r = computeListStoreComparison(facts, ['milk']);
    expect(r.pricedCount).toBe(1);
    expect(r.perItem[0].store).toBe('Aldi'); // 280 < 300
    expect(r.perItem[0].price).toBe(280);
  });
});
