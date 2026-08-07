/**
 * Pure path -> selected-tab mapping for the budget TabsContainer.
 *
 * Extracted from `TabsContainer` so the routing rule is unit-testable on its own
 * (the container itself loads the whole budget stack and is exercised by e2e).
 *
 * Two tab layouts exist (receipt plan 2026-08-06, D3):
 * - Classic budgets: Setup, Planner, Reports, History, More. Receipts,
 *   shopping lists, and recipes live under the More tab.
 * - Receipts-first budgets (`budget.receiptsFirst`): Receipts, Setup, Planner,
 *   Reports, More. Receipts is its own first tab; History moves under More.
 *
 * Planner / reports are their own tabs in both modes; everything else
 * (accounts / categories / items / setup) is the Setup tab.
 */

export type BudgetTab =
  | 'receipts'
  | 'planner'
  | 'history'
  | 'reports'
  | 'more'
  | 'setup';

export function selectedTabForPath(
  pathname: string,
  receiptsFirst: boolean = false,
): BudgetTab {
  if (pathname.includes('/planner')) return 'planner';
  if (pathname.includes('/reports')) return 'reports';
  if (pathname.includes('/history')) {
    // Receipts-first budgets have no History tab; the History page is reached
    // from (and highlights) the More tab.
    return receiptsFirst ? 'more' : 'history';
  }
  if (pathname.includes('/receipts')) {
    // Receipts is its own first tab for receipts-first budgets; classic
    // budgets reach it through the More screen.
    return receiptsFirst ? 'receipts' : 'more';
  }
  // Shopping lists + recipes live under the More screen in both modes.
  if (
    pathname.includes('/shopping-lists') ||
    pathname.includes('/recipes') ||
    pathname.includes('/more')
  ) {
    return 'more';
  }
  // Accounts / categories / items / setup all map to the Setup tab.
  return 'setup';
}
