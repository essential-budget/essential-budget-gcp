/**
 * Pure path -> selected-tab mapping for the budget TabsContainer.
 *
 * Extracted from `TabsContainer` so the routing rule is unit-testable on its own
 * (the container itself loads the whole budget stack and is exercised by e2e).
 * Receipts, shopping lists, and recipes all live under the More tab (plan section
 * 11); planner / history / reports are their own tabs; everything else
 * (accounts / categories / items / setup) is the Setup tab.
 */

export type BudgetTab = 'planner' | 'history' | 'reports' | 'more' | 'setup';

export function selectedTabForPath(pathname: string): BudgetTab {
  if (pathname.includes('/planner')) return 'planner';
  if (pathname.includes('/history')) return 'history';
  if (pathname.includes('/reports')) return 'reports';
  // Receipts + shopping lists + recipes live under the More screen.
  if (
    pathname.includes('/receipts') ||
    pathname.includes('/shopping-lists') ||
    pathname.includes('/recipes') ||
    pathname.includes('/more')
  ) {
    return 'more';
  }
  // Accounts / categories / items / setup all map to the Setup tab.
  return 'setup';
}
