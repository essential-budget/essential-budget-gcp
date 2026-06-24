/**
 * Shopping-list read-model pricing (shopping-list + recipes plan, sections 7.1,
 * 9). Prices are NEVER stored (D8); they are computed at read time for whoever
 * holds the list, by feeding the stored items through the shared `resolvePrices`
 * primitive in PURCHASE mode (list quantities are in purchase terms, so no unit
 * conversion - plan section 7.1) and folding the per-item enrichment back onto
 * each stored item.
 *
 * Kept separate from the generic item-set backbone so that backbone stays
 * surface-agnostic (lists AND recipes share it); this composer knows the
 * list-specific `EnrichedShoppingListItem` shape and the `manPrice` mapping.
 */

import type postgres from 'postgres';
import type {
  ShoppingListItem,
  EnrichedShoppingListItem,
  BasketSummary,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  resolvePrices,
  buildBasketSummary,
  type PriceableItem,
} from './item-set.service';

type Sql = postgres.Sql | postgres.TransactionSql;

/**
 * Resolve per-item estimates for a list's stored items in the holder's context
 * and build the live basket total. Empty lists short-circuit to a zeroed,
 * USD basket so a brand-new list renders the cold-start empty state rather than
 * a fabricated `$0.00` over no items (cold-start doc section 2).
 */
export async function enrichShoppingListItems(
  items: ShoppingListItem[],
  ctx: { pgUserId: string; budgetId: string; sql?: Sql },
): Promise<{ items: EnrichedShoppingListItem[]; basket: BasketSummary }> {
  if (items.length === 0) {
    return {
      items: [],
      basket: { total: 0, pricedCount: 0, unpricedCount: 0, cur: 'USD' },
    };
  }

  const priceable: PriceableItem[] = items.map((i) => ({
    prod: i.prod ?? null,
    qty: i.qty,
    unit: i.unit ?? null,
    manualUnitPrice: i.manPrice ?? null,
  }));

  const { prices, cur } = await resolvePrices(priceable, ctx, 'purchase');

  const enriched: EnrichedShoppingListItem[] = items.map((item, idx) => ({
    ...item,
    ...prices[idx],
  }));

  return { items: enriched, basket: buildBasketSummary(prices, cur) };
}
