/**
 * Per-Flow shopping-list budget forecast (product-budget-item-mapping +
 * tracked-posting plan, M7, Step 4) - the pre-shop "what will this list pull
 * from my budget" direction, the mirror of Step 3's post-shop actuals.
 *
 * Each list product is resolved to its mapped budget Flow via the remembered
 * rule (product_budget_mappings - the SAME lookup Step 3 posting uses), priced
 * in the holder's context with the SHARED resolvePrices primitive (so the
 * forecast and the live basket never drift, CLAUDE.md rule 2), and the projected
 * draw is summed per Flow: "this list will pull ~$80 from Groceries, ~$20 from
 * Home Improvement."
 *
 * Pure compute: nothing posts here (actuals post from the receipt at close-out,
 * Step 3). A non-tracking Flow still appears (forecast/info only, M6); its draw
 * is flagged `trk: false` so the UI can say it will not auto-post. Read-level RLS
 * via budget_access is enforced by every underlying read (getItems,
 * resolvePrices, resolveForCanonicals, findByBudgetId), so an unauthorized caller
 * gets an empty forecast, never another budget's spend.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import type { ListBudgetForecast } from '@my-eb-app/shared/schemas/budget-tracker';
import { createShoppingListRepository } from '../../repositories/shopping-list.repository';
import { createProductMappingRepository } from '../../repositories/product-mapping.repository';
import { createFlowRepository } from '../../repositories/flow.repository';
import { enrichShoppingListItems } from './list-pricing.service';
import { buildListForecast } from './list-forecast.compute';

type Sql = postgres.Sql | postgres.TransactionSql;

const EMPTY: ListBudgetForecast = {
  state: 'empty',
  cur: 'USD',
  total: 0,
  flows: [],
  mappedCount: 0,
  unmappedCount: 0,
  unpricedCount: 0,
};

/**
 * Read the list, price it in the holder's context, resolve product->Flow rules,
 * and build the per-Flow forecast. Every read carries the atomic budget_access
 * RLS clause, so an unauthorized caller reads an empty list -> empty forecast,
 * never another budget's spend.
 */
export async function computeListBudgetForecast(opts: {
  pgUserId: string;
  budgetId: string;
  listId: string;
  sql?: Sql;
}): Promise<ListBudgetForecast> {
  const { pgUserId, budgetId, listId } = opts;
  const sql = opts.sql ?? defaultSql;

  // 1. The list's stored items, priced in the holder's context. getItems carries
  //    the atomic budget_access RLS clause, so no access -> no rows -> empty.
  const stored = await createShoppingListRepository().getItems(
    pgUserId,
    budgetId,
    listId,
  );
  if (stored.length === 0) return EMPTY;
  const { items: priced, basket } = await enrichShoppingListItems(stored, {
    pgUserId,
    budgetId,
    sql,
  });

  // 2. Resolve each product's canonical to its mapped Flow (the remembered rule).
  const canonicals = [
    ...new Set(priced.map((i) => i.prod).filter((p): p is string => !!p)),
  ];
  const mappings = await createProductMappingRepository().resolveForCanonicals(
    pgUserId,
    budgetId,
    canonicals,
  );

  // 3. Budget Flows (name + category type + tracking flag) to label each draw.
  //    transformToFrontend can drop an invalid row to null; filter those out.
  const flows = (
    await createFlowRepository().findByBudgetId(pgUserId, budgetId)
  ).filter((f): f is Flow => f != null);

  return buildListForecast(priced, mappings, flows, basket.cur);
}
