/**
 * Home-page "recent across all budgets" helpers. Receipts, shopping lists, and
 * recipes are budget-scoped, but the home grids show the most-recent N flattened
 * across every budget. Each resulting HomeCardItem id encodes
 * `${budgetId}|${itemId}` so the click handler can navigate to the item's
 * budget-scoped detail route.
 */
import type { HomeCardItem } from '../components/HomeCard';

export const RECENT_LIMIT = 10;

/**
 * Flatten budget-scoped rows from several budgets into the most-recent `limit`
 * items, sorted by recency descending, as HomeCardItems with an encoded id.
 */
export function flattenRecent<T>(
  byBudget: Array<{ budgetId: string; items: T[] }>,
  pick: (item: T) => { id: string; label: string; recency: number },
  limit = RECENT_LIMIT,
): HomeCardItem[] {
  return byBudget
    .flatMap(({ budgetId, items }) =>
      items.map((item) => ({ budgetId, ...pick(item) })),
    )
    .sort((a, b) => b.recency - a.recency)
    .slice(0, limit)
    .map((r) => ({ id: `${r.budgetId}|${r.id}`, label: r.label }));
}

/** Split a HomeCardItem id encoded as `${budgetId}|${itemId}` (first `|` only). */
export function splitRecentId(id: string): {
  budgetId: string;
  itemId: string;
} {
  const sep = id.indexOf('|');
  return { budgetId: id.slice(0, sep), itemId: id.slice(sep + 1) };
}

/** Recency from an ISO/Date value; non-parseable values sort last. */
export function recencyOf(value: Date | string | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}
