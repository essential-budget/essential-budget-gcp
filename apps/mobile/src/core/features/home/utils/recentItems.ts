/**
 * Home-page "recent across all budgets" id helpers. Receipts, shopping lists,
 * and recipes are budget-scoped, but the home grids show the most-recent items
 * aggregated across every budget (done server-side in the dashboard request). Each
 * HomeCardItem id encodes `${budgetId}|${itemId}` so the click handler can
 * navigate to the item's budget-scoped detail route.
 */

export const RECENT_LIMIT = 10;

/** Encode a recent HomeCardItem id as `${budgetId}|${itemId}`. */
export function makeRecentId(budgetId: string, itemId: string): string {
  return `${budgetId}|${itemId}`;
}

/** Split a HomeCardItem id encoded as `${budgetId}|${itemId}` (first `|` only). */
export function splitRecentId(id: string): {
  budgetId: string;
  itemId: string;
} {
  const sep = id.indexOf('|');
  return { budgetId: id.slice(0, sep), itemId: id.slice(sep + 1) };
}
