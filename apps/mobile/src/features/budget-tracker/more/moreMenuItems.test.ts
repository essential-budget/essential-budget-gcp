/**
 * moreMenuItemsForMode: the More menu contents per workflow mode (receipt plan
 * D3). Classic budgets keep the pre-existing set exactly (Receipts, Shopping
 * Lists, Recipes); receipts-first budgets swap Receipts out for History as the
 * FIRST item (History gave its tab slot to Receipts).
 */
import { describe, it, expect } from 'vitest';
import { moreMenuItemsForMode } from './moreMenuItems';
import { ROUTES } from '@/core/features/app/Routes';

describe('moreMenuItemsForMode', () => {
  it('classic budgets: Receipts, Shopping Lists, Recipes (unchanged set and order)', () => {
    const items = moreMenuItemsForMode(false);
    expect(items.map((item) => item.label)).toEqual([
      'Receipts',
      'Shopping Lists',
      'Recipes',
    ]);
    expect(items.map((item) => item.route)).toEqual([
      ROUTES.BUDGET_TRACKER_RECEIPTS,
      ROUTES.BUDGET_TRACKER_SHOPPING_LISTS,
      ROUTES.BUDGET_TRACKER_RECIPES,
    ]);
  });

  it('receipts-first budgets: History first, then Shopping Lists and Recipes; no Receipts entry', () => {
    const items = moreMenuItemsForMode(true);
    expect(items.map((item) => item.label)).toEqual([
      'History',
      'Shopping Lists',
      'Recipes',
    ]);
    expect(items[0].route).toBe(ROUTES.BUDGET_TRACKER_HISTORY);
    expect(items.some((item) => item.id === 'receipts')).toBe(false);
  });

  it('every item carries an icon and the :budgetId route placeholder', () => {
    for (const mode of [false, true]) {
      for (const item of moreMenuItemsForMode(mode)) {
        expect(item.icon).toBeTruthy();
        expect(item.route).toContain(':budgetId');
      }
    }
  });
});
