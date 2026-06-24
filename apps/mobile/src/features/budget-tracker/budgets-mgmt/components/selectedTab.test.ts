/**
 * selectedTabForPath: the budget tab routing rule. Receipts, shopping lists, and
 * recipes all resolve to the More tab; planner / history / reports are their own
 * tabs; setup pages fall through to Setup.
 */
import { describe, it, expect } from 'vitest';
import { selectedTabForPath } from './selectedTab';

const base = '/tracker/budget/b1';

describe('selectedTabForPath', () => {
  it('maps planner / history / reports to their own tabs', () => {
    expect(selectedTabForPath(`${base}/planner`)).toBe('planner');
    expect(selectedTabForPath(`${base}/planner/month`)).toBe('planner');
    expect(selectedTabForPath(`${base}/history`)).toBe('history');
    expect(selectedTabForPath(`${base}/reports/charts/x`)).toBe('reports');
  });

  it('maps receipts, shopping lists, recipes, and more to the More tab', () => {
    expect(selectedTabForPath(`${base}/receipts`)).toBe('more');
    expect(selectedTabForPath(`${base}/shopping-lists`)).toBe('more');
    expect(selectedTabForPath(`${base}/shopping-lists/l1`)).toBe('more');
    expect(selectedTabForPath(`${base}/recipes`)).toBe('more');
    expect(selectedTabForPath(`${base}/recipes/r1`)).toBe('more');
    expect(selectedTabForPath(`${base}/more`)).toBe('more');
  });

  it('falls through to the Setup tab for accounts / categories / items / setup', () => {
    expect(selectedTabForPath(`${base}/setup`)).toBe('setup');
    expect(selectedTabForPath(`${base}/setup/accounts`)).toBe('setup');
    expect(selectedTabForPath(`${base}/setup/categories`)).toBe('setup');
    expect(selectedTabForPath(`${base}/setup/items`)).toBe('setup');
  });
});
