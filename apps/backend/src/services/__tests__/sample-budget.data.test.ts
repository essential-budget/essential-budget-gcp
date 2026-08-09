/**
 * Pins the Sample Budget to the shared canonical category tree (E3).
 *
 * The canonical tree (packages/shared/src/constants/canonical-categories.ts)
 * is the ONE chart the Sample Budget, receipt-built budgets, and the Sync
 * engine's AI example share. This suite is the drift guard the slice plan
 * requires: if the sample data stops consuming the tree, or an item points
 * at a category name the tree no longer contains (the importer would then
 * auto-create a stray category), it fails.
 */

import { describe, expect, test } from 'bun:test';
import { flattenCanonicalCategories } from '@my-eb-app/shared';
import { SAMPLE_BUDGET_DATA } from '../sample-budget.service';

describe('SAMPLE_BUDGET_DATA categories', () => {
  test('are exactly the flattened canonical tree (equivalence pin, E3)', () => {
    expect(SAMPLE_BUDGET_DATA.categories).toEqual(flattenCanonicalCategories());
  });

  test('every item resolves to a canonical category BY NAME (no importer auto-create fallback)', () => {
    const names = new Set(SAMPLE_BUDGET_DATA.categories.map((c) => c.nm));
    for (const item of SAMPLE_BUDGET_DATA.items) {
      expect(names.has(item.cat), `${item.nm} -> ${item.cat}`).toBe(true);
    }
  });

  test('every item references a defined account', () => {
    const accounts = new Set(SAMPLE_BUDGET_DATA.accounts.map((a) => a.nm));
    for (const item of SAMPLE_BUDGET_DATA.items) {
      expect(accounts.has(item.act), `${item.nm} -> ${item.act}`).toBe(true);
    }
  });

  test('the utility bills sit in the split Utilities subcategories', () => {
    const catOf = new Map(
      SAMPLE_BUDGET_DATA.items.map((i) => [i.nm, i.cat] as const),
    );
    expect(catOf.get('Electric Bill')).toBe('Electric');
    expect(catOf.get('Water Bill')).toBe('Water');
    expect(catOf.get('Natural Gas Bill')).toBe('Natural Gas');
    expect(catOf.get('Internet Bill')).toBe('Internet');
    expect(catOf.get('Cell Phone Bill')).toBe('Phone');
  });
});
