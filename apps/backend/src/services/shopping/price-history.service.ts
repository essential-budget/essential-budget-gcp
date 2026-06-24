/**
 * Unit-aware personal price history (shopping-list + recipes plan, section 5.1
 * BUILD; section 7.1 step 1).
 *
 * The spine of `resolvePrices`: for a budget member, the median + latest
 * effective unit price they actually paid for each requested `product_canonical`,
 * at that product's TYPICAL purchase unit. No reusable service existed - the
 * closest (`fetchUserProductAggregates` in the community service) groups by
 * product only, ignores the unit, and bakes in the insights min-purchase /
 * basket caps. This one:
 *   - groups by (product, unit) and picks the dominant unit per product, so
 *     "milk by the gallon" and "milk by the ounce" never blend (D13);
 *   - matches WITHIN `taxonomy_version` (plan section 5.1), so a future taxonomy
 *     bump never silently mis-prices stored items;
 *   - returns a price from a single purchase (no insights min-purchase gate):
 *     even one prior buy is a useful personal estimate.
 *
 * RLS-scoped to a budget member via `budget_access`, exactly like every other
 * receipt read. Effective per-unit price precedence matches the insights engine
 * (`effectivePrice`): parsed unit price, else total/qty, else the line total.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';

type Sql = postgres.Sql | postgres.TransactionSql;

export interface ProductPrice {
  prod: string;
  /** The product's dominant purchase unit (most purchases), null when none recorded a unit. */
  unit: string | null;
  /** Median effective price per `unit`, cents. */
  medianPrice: number;
  /** Most recent effective price at the dominant unit, cents. */
  latestPrice: number;
  /** Eligible purchases at the dominant unit. */
  unitCount: number;
  /** All eligible purchases of this product (any unit). */
  totalCount: number;
  currency: string;
  /** Most recent eligible purchase date, 'YYYY-MM-DD' (any unit) - for replenishment. */
  lastDate: string;
  /** Earliest eligible purchase date, 'YYYY-MM-DD' (any unit). */
  firstDate: string;
}

interface PriceRow {
  prod: string;
  unit: string | null;
  currency: string;
  median_price: number | string;
  latest_price: number | string;
  unit_count: number | string;
  total_count: number | string;
  last_date: string;
  first_date: string;
}

/**
 * Personal price history for the given products in a budget, keyed by
 * `product_canonical`. Products with no eligible purchases are simply absent
 * from the map. Empty `products` short-circuits to an empty map.
 */
export async function getProductPriceHistory(
  pgUserId: string,
  budgetId: string,
  products: string[],
  sql: Sql = defaultSql,
  taxonomyVersion: number = PRODUCT_TAXONOMY_VERSION,
): Promise<Map<string, ProductPrice>> {
  const unique = [...new Set(products.filter(Boolean))];
  if (unique.length === 0) return new Map();

  const rows = await sql<PriceRow[]>`
    WITH eligible AS (
      SELECT rli.product_canonical AS prod,
             rli.unit AS unit,
             r.currency AS currency,
             r.receipt_date AS dt,
             CASE
               WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0
                 THEN rli.unit_price
               WHEN rli.quantity IS NOT NULL AND rli.quantity > 0
                 THEN round(rli.total_price::numeric / rli.quantity)::int
               ELSE rli.total_price
             END AS eff_price
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.receipt_date IS NOT NULL
        AND rli.product_canonical = ANY(${unique}::text[])
        AND rli.taxonomy_version = ${taxonomyVersion}
        AND rli.is_discount = false
    ),
    per_unit AS (
      SELECT prod, unit, currency,
             round(percentile_cont(0.5)
               WITHIN GROUP (ORDER BY eff_price))::int AS median_price,
             (array_agg(eff_price ORDER BY dt DESC))[1] AS latest_price,
             count(*)::int AS unit_count,
             max(dt) AS unit_last
      FROM eligible
      GROUP BY prod, unit, currency
    ),
    ranked AS (
      SELECT *, row_number() OVER (
        PARTITION BY prod
        ORDER BY unit_count DESC, unit_last DESC
      ) AS rn
      FROM per_unit
    ),
    totals AS (
      SELECT prod, count(*)::int AS total_count,
             to_char(max(dt), 'YYYY-MM-DD') AS last_date,
             to_char(min(dt), 'YYYY-MM-DD') AS first_date
      FROM eligible
      GROUP BY prod
    )
    SELECT r.prod, r.unit, r.currency,
           r.median_price, r.latest_price, r.unit_count,
           t.total_count, t.last_date, t.first_date
    FROM ranked r
    INNER JOIN totals t ON t.prod = r.prod
    WHERE r.rn = 1
  `;

  const out = new Map<string, ProductPrice>();
  for (const r of rows) {
    out.set(r.prod, {
      prod: r.prod,
      unit: r.unit,
      medianPrice: Number(r.median_price),
      latestPrice: Number(r.latest_price),
      unitCount: Number(r.unit_count),
      totalCount: Number(r.total_count),
      currency: r.currency,
      lastDate: r.last_date,
      firstDate: r.first_date,
    });
  }
  return out;
}
