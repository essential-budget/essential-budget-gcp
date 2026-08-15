/**
 * Trip-plan loader (shopping-list + recipes plan, section 7.2). Loads the
 * holder's eligible per-store line facts and hands them to the pure
 * `computeListStoreComparison` (store-comparison.compute.ts).
 *
 * Two views over the SAME per-store price data, grounded in the holder's own
 * receipt history (community medians are per-area, not per-store, so they cannot
 * answer "which store"): the cheapest single store (one stop) and a per-item
 * multi-store breakdown (buy each item where it is cheapest), with the split
 * total vs the one-stop total. The eligible-fact loader is the same one the
 * shopping price memory uses (CLAUDE.md rule 2).
 *
 * The per-product LABEL the plan prints comes from the facts, and a fact's name
 * is re-derived through the budget's product name memory inside
 * `fetchEligibleFacts` (I.5, I9, D-078) rather than read off `name_normalized`.
 * So a product the user has corrected is named their way here, in the receipt
 * card, in the reports and in the add-item bar alike. Nothing about the trip
 * plan's ARITHMETIC is touched by it: every store, median and total below keys
 * on `prod` (`product_canonical`) and prices, never on the name.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import type { ListStoreComparison } from '@my-eb-app/shared/schemas/budget-tracker';
import { fetchEligibleFacts } from '../receipt-facts';
import {
  computeListStoreComparison,
  sparseStoreComparison,
  type BasketEntry,
} from './store-comparison.compute';

type Sql = postgres.Sql | postgres.TransactionSql;

export { computeListStoreComparison } from './store-comparison.compute';

/**
 * Load the holder's eligible facts and compute the basket trip plan. RLS is
 * enforced by `fetchEligibleFacts` (budget_access read scope). `basket` carries
 * the list quantities so the plan totals match the basket bar.
 */
export async function getListStoreComparison(
  pgUserId: string,
  budgetId: string,
  basket: BasketEntry[],
  sql: Sql = defaultSql,
): Promise<ListStoreComparison> {
  const withProduct = basket.filter((entry) => entry.prod);
  if (withProduct.length === 0) return sparseStoreComparison('USD', 0);
  const facts = await fetchEligibleFacts(pgUserId, budgetId, sql);
  return computeListStoreComparison(facts, withProduct);
}
