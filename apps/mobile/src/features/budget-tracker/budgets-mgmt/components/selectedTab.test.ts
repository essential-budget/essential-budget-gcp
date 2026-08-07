/**
 * selectedTabForPath: the budget tab routing rule, in both workflow modes
 * (receipt plan D3). Classic: receipts, shopping lists, and recipes resolve to
 * the More tab; planner / history / reports are their own tabs; setup pages
 * fall through to Setup. Receipts-first: receipts is its own tab and history
 * resolves to More; everything else is unchanged.
 */
import { describe, it, expect } from 'vitest';
import { selectedTabForPath } from './selectedTab';

const base = '/tracker/budget/b1';

describe('selectedTabForPath (classic budgets)', () => {
  it('maps planner / history / reports to their own tabs', () => {
    expect(selectedTabForPath(`${base}/planner`)).toBe('planner');
    expect(selectedTabForPath(`${base}/planner/month`)).toBe('planner');
    expect(selectedTabForPath(`${base}/history`)).toBe('history');
    expect(selectedTabForPath(`${base}/reports/charts/x`)).toBe('reports');
  });

  it('maps receipts, shopping lists, recipes, and more to the More tab', () => {
    expect(selectedTabForPath(`${base}/receipts`)).toBe('more');
    expect(selectedTabForPath(`${base}/receipts/r9`)).toBe('more');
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

  it('is the default when the mode argument is omitted', () => {
    expect(selectedTabForPath(`${base}/receipts`)).toBe(
      selectedTabForPath(`${base}/receipts`, false),
    );
    expect(selectedTabForPath(`${base}/history`)).toBe(
      selectedTabForPath(`${base}/history`, false),
    );
  });
});

describe('selectedTabForPath (receipts-first budgets)', () => {
  it('maps receipt pages to their own Receipts tab', () => {
    expect(selectedTabForPath(`${base}/receipts`, true)).toBe('receipts');
    expect(selectedTabForPath(`${base}/receipts/r9`, true)).toBe('receipts');
  });

  it('maps history to the More tab (History lives under More)', () => {
    expect(selectedTabForPath(`${base}/history`, true)).toBe('more');
  });

  it('keeps every other mapping identical to classic', () => {
    expect(selectedTabForPath(`${base}/planner`, true)).toBe('planner');
    expect(selectedTabForPath(`${base}/reports/charts/x`, true)).toBe(
      'reports',
    );
    expect(selectedTabForPath(`${base}/shopping-lists`, true)).toBe('more');
    expect(selectedTabForPath(`${base}/recipes/r1`, true)).toBe('more');
    expect(selectedTabForPath(`${base}/more`, true)).toBe('more');
    expect(selectedTabForPath(`${base}/setup/accounts`, true)).toBe('setup');
  });
});
