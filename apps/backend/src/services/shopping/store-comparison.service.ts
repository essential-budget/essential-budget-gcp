/**
 * "Where to buy this list" loader (shopping-list + recipes plan, section 7.2,
 * Phase 3). Loads the holder's eligible per-store line facts and hands them to
 * the pure `computeListStoreComparison` (store-comparison.compute.ts).
 *
 * Two views over the SAME per-store price data, grounded in the holder's own
 * receipt history (community medians are per-area, not per-store, so they cannot
 * answer "which store"): the cheapest single store (one-stop) and a per-item
 * multi-store breakdown (buy each item where it is cheapest), with the optimized
 * split total vs the one-stop total. The eligible-fact loader is the same one
 * the receipt Store Showdown uses (CLAUDE.md rule 2).
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import type { ListStoreComparison } from '@my-eb-app/shared/schemas/budget-tracker';
import { fetchEligibleFacts } from '../receipt-insights.service';
import {
  computeListStoreComparison,
  sparseStoreComparison,
} from './store-comparison.compute';

type Sql = postgres.Sql | postgres.TransactionSql;

export { computeListStoreComparison } from './store-comparison.compute';

/**
 * Load the holder's eligible facts and compute the basket store comparison.
 * RLS is enforced by `fetchEligibleFacts` (budget_access read scope).
 */
export async function getListStoreComparison(
  pgUserId: string,
  budgetId: string,
  basketProds: string[],
  sql: Sql = defaultSql,
): Promise<ListStoreComparison> {
  const unique = [...new Set(basketProds.filter(Boolean))];
  if (unique.length === 0) return sparseStoreComparison('USD', 0);
  const facts = await fetchEligibleFacts(pgUserId, budgetId, sql);
  return computeListStoreComparison(facts, unique);
}
