/**
 * Item-set primitive tests (shopping-list + recipes plan, section 5). Covers the
 * pure cores: canonical resolution (D14), unit-price application incl. recipe
 * cross-dimension density bridging + coarsening (D13, density plan D.2),
 * basket/recipe summaries, merge-by-canonical
 * (scale + sum + same-dimension convert), and publish/import snapshot integrity
 * (no personal prices leak). No DB.
 */

import { describe, test, expect } from 'bun:test';
import type { ItemPrice } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  resolveEntryCanonical,
  applyUnitPrice,
  buildBasketSummary,
  buildRecipeCost,
  materializeIntoList,
  buildPublishSnapshot,
  snapshotToEntries,
} from '../shopping/item-set.service';

describe('resolveEntryCanonical (D14: identical canonicalizer)', () => {
  test('explicit prod wins, including an explicit "other"', () => {
    expect(resolveEntryCanonical({ prod: 'milk', nm: 'whatever' })).toBe(
      'milk',
    );
    expect(resolveEntryCanonical({ prod: 'other', nm: 'x' })).toBe('other');
  });

  test('an exact taxonomy name is keyed', () => {
    expect(resolveEntryCanonical({ nm: 'milk' })).toBe('milk');
    expect(resolveEntryCanonical({ nm: 'Eggs ' })).toBe('eggs');
  });

  test('free text that would fall back to "other" is left unkeyed', () => {
    expect(resolveEntryCanonical({ nm: 'Chobani Greek yogurt 0%' })).toBeNull();
    expect(resolveEntryCanonical({ nm: 'mystery item' })).toBeNull();
  });
});

describe('applyUnitPrice (D13)', () => {
  test('lists multiply at typical-purchase granularity, no conversion', () => {
    expect(
      applyUnitPrice(
        'personal',
        350,
        'gal',
        { qty: 2, unit: 'gal' },
        'purchase',
      ),
    ).toEqual({ estSource: 'personal', estUnitPrice: 350, lineTotal: 700 });
    // Unit mismatch is ignored for lists (plan section 7.1).
    expect(
      applyUnitPrice('personal', 350, 'gal', { qty: 2, unit: 'qt' }, 'purchase')
        .lineTotal,
    ).toBe(700);
  });

  test('recipes convert within-dimension exactly', () => {
    // 2 qt of milk priced per gallon: 2 qt = 0.5 gal -> 175c.
    const r = applyUnitPrice(
      'personal',
      350,
      'gal',
      { qty: 2, unit: 'qt' },
      'cooking',
    );
    expect(r.lineTotal).toBe(175);
    expect(r.approx).toBeUndefined();
  });

  test('recipes with a bare count default to each (eggs by the dozen)', () => {
    // 2 eggs priced per dozen ($3.00): 2/12 * 300 = 50c.
    const r = applyUnitPrice('personal', 300, 'dozen', { qty: 2 }, 'cooking');
    expect(r.lineTotal).toBe(50);
    expect(r.approx).toBeUndefined();
  });

  test('recipe cross-dimension coarsens to a typical-package estimate (approx)', () => {
    // 1 cup of an unkeyed ingredient priced per pound: volume vs weight and no
    // density for it, so the whole unit price stands, flagged approx (D13).
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { qty: 1, unit: 'cup' },
      'cooking',
    );
    expect(r.approx).toBe(true);
    expect(r.lineTotal).toBe(200);
  });

  test('quantity defaults to 1', () => {
    expect(applyUnitPrice('manual', 250, 'ea', {}, 'purchase').lineTotal).toBe(
      250,
    );
  });
});

describe('applyUnitPrice cross-dimension density (D.2)', () => {
  test('a cup of flour priced per pound costs the cup, not the pound', () => {
    // Flour at $2.00/lb. 1 cup is ~125 g = ~0.2756 lb -> ~55c, not 200c.
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: 'flour', qty: 1, unit: 'cup' },
      'cooking',
    );
    expect(r.lineTotal).toBe(55);
    // Locked decision 4: packing varies, so the estimate label stays.
    expect(r.approx).toBe(true);
  });

  test('three cups cost three times one cup (the defect this closes)', () => {
    const one = applyUnitPrice(
      'personal',
      900,
      'lb',
      { prod: 'sugar', qty: 1, unit: 'cup' },
      'cooking',
    );
    const three = applyUnitPrice(
      'personal',
      900,
      'lb',
      { prod: 'sugar', qty: 3, unit: 'cup' },
      'cooking',
    );
    expect(one.lineTotal).toBeGreaterThan(0);
    // Proportional to within integer-cent rounding (money is cents, and each
    // line rounds once, so 3x a rounded cup can differ by a cent).
    expect(
      Math.abs((three.lineTotal as number) - (one.lineTotal as number) * 3),
    ).toBeLessThanOrEqual(1);
    // Before D.2 BOTH were the flat unit price; that is what regressing looks
    // like, and it is the assertion that must never be dropped.
    expect(one.lineTotal).not.toBe(900);
    expect(three.lineTotal).not.toBe(900);
  });

  test('weight measured against a volume price also bridges', () => {
    // Water at $1.00/gal; 500 g is 500 ml = ~0.1321 gal -> ~13c.
    const r = applyUnitPrice(
      'personal',
      100,
      'gal',
      { prod: 'water', qty: 500, unit: 'g' },
      'cooking',
    );
    expect(r.lineTotal).toBe(13);
    expect(r.approx).toBe(true);
  });

  test('a product with no density entry keeps the whole-unit-price fallback', () => {
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: 'pickles and olives', qty: 3, unit: 'cup' },
      'cooking',
    );
    expect(r.lineTotal).toBe(200);
    expect(r.approx).toBe(true);
  });

  test('an unkeyed ingredient keeps the whole-unit-price fallback', () => {
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: null, qty: 3, unit: 'cup' },
      'cooking',
    );
    expect(r.lineTotal).toBe(200);
    expect(r.approx).toBe(true);
  });

  test('count never bridges, even for a product with a density', () => {
    // "2 flour" against a price per pound is meaningless without an average
    // weight per item; the honest fallback stands.
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: 'flour', qty: 2 },
      'cooking',
    );
    expect(r.lineTotal).toBe(200);
    expect(r.approx).toBe(true);
  });

  test('same-dimension pricing is untouched by density', () => {
    // 2 qt of milk priced per gallon still converts exactly and stays exact.
    const r = applyUnitPrice(
      'personal',
      350,
      'gal',
      { prod: 'milk', qty: 2, unit: 'qt' },
      'cooking',
    );
    expect(r.lineTotal).toBe(175);
    expect(r.approx).toBeUndefined();
  });

  test('purchase mode is untouched by density', () => {
    // Lists never convert: quantity is already in purchase terms.
    const r = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: 'flour', qty: 2, unit: 'cup' },
      'purchase',
    );
    expect(r.lineTotal).toBe(400);
    expect(r.approx).toBeUndefined();
  });

  test('buildRecipeCost still counts a density line as approximate', () => {
    const density = applyUnitPrice(
      'personal',
      200,
      'lb',
      { prod: 'flour', qty: 1, unit: 'cup' },
      'cooking',
    );
    const exact = applyUnitPrice(
      'personal',
      350,
      'gal',
      { prod: 'milk', qty: 2, unit: 'qt' },
      'cooking',
    );
    const cost = buildRecipeCost(
      [density, exact, { estSource: 'none' }],
      2,
      'USD',
    );
    // Locked decision 4: the counts do not move, only the money.
    expect(cost.approxCount).toBe(1);
    expect(cost.pricedCount).toBe(1);
    expect(cost.unpricedCount).toBe(1);
    expect(cost.total).toBe(55 + 175);
  });
});

describe('buildBasketSummary', () => {
  test('sums priced items and counts the unpriced', () => {
    const prices: ItemPrice[] = [
      { estSource: 'personal', estUnitPrice: 300, lineTotal: 300 },
      { estSource: 'community', estUnitPrice: 200, lineTotal: 400 },
      { estSource: 'none' },
    ];
    expect(buildBasketSummary(prices, 'USD')).toEqual({
      total: 700,
      pricedCount: 2,
      unpricedCount: 1,
      cur: 'USD',
    });
  });
});

describe('buildRecipeCost', () => {
  test('separates confident from approximate, divides per serving', () => {
    const prices: ItemPrice[] = [
      { estSource: 'personal', estUnitPrice: 100, lineTotal: 100 },
      {
        estSource: 'personal',
        estUnitPrice: 200,
        lineTotal: 200,
        approx: true,
      },
      { estSource: 'none' },
    ];
    expect(buildRecipeCost(prices, 2, 'USD')).toEqual({
      total: 300,
      pricedCount: 1,
      approxCount: 1,
      unpricedCount: 1,
      perServing: 150,
      cur: 'USD',
    });
  });

  test('omits perServing when servings unknown', () => {
    expect(buildRecipeCost([], undefined, 'USD').perServing).toBeUndefined();
  });
});

describe('materializeIntoList (merge by canonical)', () => {
  test('two sets needing eggs become one summed line', () => {
    const out = materializeIntoList([
      { entries: [{ prod: 'eggs', nm: 'eggs', qty: 1, unit: 'ea' }] },
      { entries: [{ prod: 'eggs', nm: 'eggs', qty: 1, unit: 'ea' }] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].qty).toBe(2);
  });

  test('scales by servings then merges', () => {
    const out = materializeIntoList([
      {
        entries: [{ prod: 'flour', nm: 'flour', qty: 2, unit: 'cup' }],
        scale: 2,
      },
      { entries: [{ prod: 'flour', nm: 'flour', qty: 1, unit: 'cup' }] },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].qty).toBe(5); // 2*2 + 1
  });

  test('same canonical, same dimension, different units are converted and summed', () => {
    const out = materializeIntoList([
      {
        entries: [
          { prod: 'tomatoes', nm: 'tomatoes', qty: 1, unit: 'cup' },
          { prod: 'tomatoes', nm: 'tomatoes', qty: 8, unit: 'floz' }, // = 1 cup
        ],
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].qty).toBeCloseTo(2, 4);
    expect(out[0].unit).toBe('cup');
  });

  test('same canonical but cross-dimension stays as separate lines', () => {
    const out = materializeIntoList([
      {
        entries: [
          { prod: 'flour', nm: 'flour', qty: 1, unit: 'cup' },
          { prod: 'flour', nm: 'flour', qty: 200, unit: 'g' },
        ],
      },
    ]);
    expect(out).toHaveLength(2);
  });

  test('entries with no canonical never merge', () => {
    const out = materializeIntoList([
      {
        entries: [
          { nm: 'Special sauce', qty: 1 },
          { nm: 'Special sauce', qty: 1 },
        ],
      },
    ]);
    expect(out).toHaveLength(2);
  });

  test('mergeByCanonical:false keeps every line', () => {
    const out = materializeIntoList(
      [
        {
          entries: [
            { prod: 'eggs', nm: 'eggs', qty: 1, unit: 'ea' },
            { prod: 'eggs', nm: 'eggs', qty: 1, unit: 'ea' },
          ],
        },
      ],
      { mergeByCanonical: false },
    );
    expect(out).toHaveLength(2);
  });
});

describe('publish / import snapshot integrity (D8)', () => {
  test('round-trips items and carries no personal price/store', () => {
    const entries = [
      { prod: 'milk', nm: 'milk', qty: 1, unit: 'gal', brand: 'Store Brand' },
      { nm: 'Special sauce', qty: 2 },
    ];
    const snap = buildPublishSnapshot('recipe', 'Pancakes', entries, {
      instructions: 'Mix and cook',
      servings: 4,
    });
    expect(snap.kind).toBe('recipe');
    expect(snap.title).toBe('Pancakes');
    expect(snap.servings).toBe(4);
    expect(snap.items).toHaveLength(2);
    // No price / store fields ever appear on a snapshot.
    expect(JSON.stringify(snap)).not.toContain('Price');
    expect(JSON.stringify(snap)).not.toContain('store');

    const back = snapshotToEntries(snap);
    expect(back[0].prod).toBe('milk');
    expect(back[0].nm).toBe('milk');
    // An unkeyed free-text entry is re-clamped on import (stays unkeyed here).
    expect(back[1].prod).toBeUndefined();
  });
});
