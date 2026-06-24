/**
 * Add-item autocomplete (shopping-list + recipes plan, section 7.2).
 *
 * ONE source only: the holder's own purchase history (`receipt_line_items`,
 * RLS-scoped to the budget), products ranked by how often they were bought,
 * each carrying the aisle hint (`category_hint`) + typical unit + brand the
 * receipts already recorded. We deliberately do NOT volunteer items from the
 * grocery taxonomy for things never bought: a shopping list is personal and
 * is not always groceries (a hardware-store list, say), so suggesting "milk"
 * would presume a context the user never asked for (James, 2026-06-21). With
 * zero matching history the bar simply returns nothing and the user types
 * freely; the taxonomy still backs canonicalization for pricing, just not
 * suggestions.
 *
 * Pure SQL + arithmetic over already-parsed data: no AI, free (D5). Matching is
 * scoped to the current `taxonomy_version` so suggestions always price.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import type { ShoppingSuggestion } from '@my-eb-app/shared/schemas/budget-tracker';

type Sql = postgres.Sql | postgres.TransactionSql;

interface SuggestionRow {
  prod: string;
  nm: string | null;
  brand: string | null;
  unit: string | null;
  cat_hint: string | null;
  freq: number | string;
}

/** Default suggestion count; the bar shows a short list, not a catalogue. */
export const AUTOCOMPLETE_DEFAULT_LIMIT = 8;
const AUTOCOMPLETE_MAX_LIMIT = 25;

/**
 * Add-item suggestions for `query` (a prefix the user is typing; an empty query
 * returns their most-bought items). Drawn only from what this holder has
 * actually purchased - never volunteered from the taxonomy.
 */
export async function getAddItemSuggestions(
  pgUserId: string,
  budgetId: string,
  query: string,
  limit: number = AUTOCOMPLETE_DEFAULT_LIMIT,
  sql: Sql = defaultSql,
): Promise<ShoppingSuggestion[]> {
  const cap = Math.min(
    Math.max(1, Math.trunc(limit) || 1),
    AUTOCOMPLETE_MAX_LIMIT,
  );
  const q = query.trim().toLowerCase();
  // Prefix match on name/canonical, plus a looser contains-match on the raw
  // text, so "grnd beef" off a receipt still surfaces under "beef".
  const prefix = `${q}%`;
  const contains = `%${q}%`;

  const history = await sql<SuggestionRow[]>`
    SELECT rli.product_canonical AS prod,
           (array_agg(coalesce(rli.name_normalized, rli.product_canonical)
             ORDER BY rli.created_at DESC))[1] AS nm,
           (array_agg(rli.brand ORDER BY rli.created_at DESC)
             FILTER (WHERE rli.brand IS NOT NULL))[1] AS brand,
           (array_agg(rli.unit ORDER BY rli.created_at DESC)
             FILTER (WHERE rli.unit IS NOT NULL))[1] AS unit,
           (array_agg(rli.category_hint ORDER BY rli.created_at DESC)
             FILTER (WHERE rli.category_hint IS NOT NULL))[1] AS cat_hint,
           count(*)::int AS freq
    FROM receipt_line_items rli
    INNER JOIN receipts r ON r.id = rli.receipt_id
    INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
    WHERE rli.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND r.parse_status = 'C'
      AND rli.is_discount = false
      AND rli.product_canonical IS NOT NULL
      AND rli.taxonomy_version = ${PRODUCT_TAXONOMY_VERSION}
      ${
        q === ''
          ? sql``
          : sql`AND (rli.product_canonical ILIKE ${prefix}
                 OR rli.name_normalized ILIKE ${prefix}
                 OR rli.raw_text ILIKE ${contains})`
      }
    GROUP BY rli.product_canonical
    ORDER BY freq DESC, max(rli.created_at) DESC
    LIMIT ${cap}
  `;

  return history.map((row) => ({
    prod: row.prod,
    nm: row.nm ?? row.prod,
    ...(row.brand && { brand: row.brand }),
    ...(row.unit && { unit: row.unit }),
    ...(row.cat_hint && { catHint: row.cat_hint }),
    freq: Number(row.freq),
  }));
}
