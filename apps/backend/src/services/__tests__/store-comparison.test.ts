/**
 * Pure unit tests for the list trip-plan compute (shopping-list plan 7.2).
 * No database: crafted InsightFact[] in, ListStoreComparison out.
 *
 * `TODAY` is passed explicitly so the trailing-window guard is deterministic.
 */

import { describe, test, expect } from 'bun:test';
import {
  computeListStoreComparison,
  STORE_COMPARISON_WINDOW_DAYS,
  type BasketEntry,
} from '../shopping/store-comparison.compute';
import type { InsightFact } from '../receipt-facts';

const TODAY = '2026-03-15';
const RECENT = '2026-03-10';

let seq = 0;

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
    date: RECENT,
    effPrice,
    total: effPrice,
    qty: 1,
    unit: 'ea',
    cur: 'USD',
    corrected: false,
    rcptId: `r-${++seq}`,
    ...extra,
  };
}

/** A store that has bought `prod` enough times to be a price source. */
function priced(
  prod: string,
  merchant: string,
  effPrice: number,
  extra: Partial<InsightFact> = {},
): InsightFact[] {
  return [
    fact(prod, merchant, effPrice, extra),
    fact(prod, merchant, effPrice, extra),
  ];
}

const item = (prod: string, qty = 1): BasketEntry => ({ prod, qty });

describe('computeListStoreComparison', () => {
  test('cheapest single store + per-item split over two stores', () => {
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('eggs', 'Kroger', 250),
      ...priced('milk', 'Whole Foods', 400),
      ...priced('eggs', 'Whole Foods', 200),
    ];

    const r = computeListStoreComparison(
      facts,
      [item('milk'), item('eggs')],
      TODAY,
    );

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

    // One stop: both cover 2 items; Kroger is cheaper (550 vs 600).
    expect(r.cheapestStore).toBe('Kroger');
    expect(r.cheapestStoreTotal).toBe(550);
    expect(r.cheapestStoreCoverage).toBe(2);
    expect(r.savedBySplitting).toBe(50);

    // Stores sorted by total ascending.
    expect(r.stores.map((s) => s.store)).toEqual(['Kroger', 'Whole Foods']);
    expect(r.stores[0].total).toBe(550);
  });

  test('prices the basket at list quantities, not one of each', () => {
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('eggs', 'Kroger', 250),
      ...priced('milk', 'Aldi', 280),
      ...priced('eggs', 'Aldi', 260),
    ];

    const r = computeListStoreComparison(
      facts,
      [item('milk', 3), item('eggs', 2)],
      TODAY,
    );

    const milk = r.perItem.find((p) => p.prod === 'milk')!;
    expect(milk.qty).toBe(3);
    expect(milk.price).toBe(280); // Aldi, per unit
    expect(milk.lineTotal).toBe(840); // 280 x 3
    // Split: milk 3 @ Aldi 840 + eggs 2 @ Kroger 500.
    expect(r.splitTotal).toBe(1340);
    // One stop: Kroger 3x300 + 2x250 = 1400; Aldi 3x280 + 2x260 = 1360.
    expect(r.cheapestStore).toBe('Aldi');
    expect(r.cheapestStoreTotal).toBe(1360);
    expect(r.savedBySplitting).toBe(20); // 1360 vs 1340
  });

  test('a duplicated basket line sums its quantity rather than overwriting', () => {
    const facts = priced('milk', 'Kroger', 300);
    const r = computeListStoreComparison(
      facts,
      [item('milk', 2), item('milk', 1)],
      TODAY,
    );
    expect(r.basketCount).toBe(1);
    expect(r.perItem[0].qty).toBe(3);
    expect(r.perItem[0].lineTotal).toBe(900);
  });

  test('a store needs repeat purchases of a product before it prices it', () => {
    const facts = [
      ...priced('milk', 'Kroger', 300),
      fact('milk', 'Aldi', 100), // one lucky shop, not a price
    ];
    const r = computeListStoreComparison(facts, [item('milk')], TODAY);
    // Aldi is not a source, so there is nothing to compare and no fake saving.
    expect(r.state).toBe('sparse');
    expect(r.perItem[0].store).toBe('Kroger');
    expect(r.perItem[0].price).toBe(300);
    expect(r.savedBySplitting).toBe(0);
  });

  test('purchases outside the trailing window do not price a basket', () => {
    const stale = '2024-01-05'; // well beyond the window
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('milk', 'Aldi', 100, { date: stale }),
    ];
    const r = computeListStoreComparison(facts, [item('milk')], TODAY);
    expect(r.state).toBe('sparse'); // Aldi aged out, one store left
    expect(r.perItem[0].store).toBe('Kroger');
    expect(r.perItem[0].price).toBe(300);
  });

  test('the window boundary is inclusive', () => {
    const edge = '2025-03-15'; // exactly 365 days before TODAY
    expect(STORE_COMPARISON_WINDOW_DAYS).toBe(365);
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('milk', 'Aldi', 250, { date: edge }),
    ];
    const r = computeListStoreComparison(facts, [item('milk')], TODAY);
    expect(r.state).toBe('ready');
    expect(r.perItem[0].store).toBe('Aldi');
  });

  test('compares only within a product dominant purchase unit', () => {
    const facts = [
      // Kroger sells beef by the pound, twice: $6.00/lb.
      ...priced('beef', 'Kroger', 600, { unit: 'lb' }),
      // Aldi's only beef lines are per-each trays at $4.00. Cheaper per line,
      // but not per pound, so it must not win on a basis mismatch.
      ...priced('beef', 'Aldi', 400, { unit: 'ea' }),
    ];
    const r = computeListStoreComparison(facts, [item('beef')], TODAY);
    // 'lb' and 'ea' tie on count; whichever is dominant, only that basis is
    // compared, so exactly one store prices the product and there is no split.
    expect(r.pricedCount).toBe(1);
    expect(r.state).toBe('sparse');
    expect(r.savedBySplitting).toBe(0);
  });

  test('unit comparison ignores case and surrounding space', () => {
    const facts = [
      ...priced('beef', 'Kroger', 600, { unit: 'LB' }),
      ...priced('beef', 'Aldi', 500, { unit: ' lb ' }),
    ];
    const r = computeListStoreComparison(facts, [item('beef')], TODAY);
    expect(r.state).toBe('ready');
    expect(r.perItem[0].store).toBe('Aldi');
    expect(r.perItem[0].price).toBe(500);
  });

  test('one store -> sparse (nothing to choose between), per-item still resolves', () => {
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('eggs', 'Kroger', 250),
    ];
    const r = computeListStoreComparison(
      facts,
      [item('milk'), item('eggs')],
      TODAY,
    );
    expect(r.state).toBe('sparse');
    expect(r.pricedCount).toBe(2);
    expect(r.cheapestStore).toBe('Kroger');
    expect(r.savedBySplitting).toBe(0); // no alternative store
  });

  test('basket product with no history is counted but unpriced', () => {
    const facts = [
      ...priced('milk', 'Kroger', 300),
      ...priced('milk', 'Whole Foods', 400),
    ];
    const r = computeListStoreComparison(
      facts,
      [item('milk'), item('caviar')],
      TODAY,
    );
    expect(r.basketCount).toBe(2);
    expect(r.pricedCount).toBe(1); // only milk has store prices
    expect(r.perItem.map((p) => p.prod)).toEqual(['milk']);
  });

  test('empty basket and no facts are sparse, never throwing', () => {
    expect(computeListStoreComparison([], [], TODAY).state).toBe('sparse');
    expect(
      computeListStoreComparison([], [item('milk')], TODAY).pricedCount,
    ).toBe(0);
    expect(
      computeListStoreComparison(priced('milk', '', 300), [item('milk')], TODAY)
        .state,
    ).toBe('sparse'); // blank merchant excluded
  });

  test('ignores zero-priced facts and non-basket products', () => {
    const facts = [
      fact('milk', 'Kroger', 0), // zero price ignored
      ...priced('milk', 'Kroger', 300),
      ...priced('milk', 'Aldi', 280),
      ...priced('soda', 'Kroger', 150), // not in basket
    ];
    const r = computeListStoreComparison(facts, [item('milk')], TODAY);
    expect(r.pricedCount).toBe(1);
    expect(r.perItem[0].store).toBe('Aldi'); // 280 < 300
    expect(r.perItem[0].price).toBe(280);
  });
});
