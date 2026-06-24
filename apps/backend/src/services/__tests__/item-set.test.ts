/**
 * Item-set primitive tests (shopping-list + recipes plan, section 5). Covers the
 * pure cores: canonical resolution (D14), unit-price application incl. recipe
 * cross-dimension coarsening (D13), basket/recipe summaries, merge-by-canonical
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
    // 1 cup flour priced per pound: volume vs weight, no density -> approx.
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
