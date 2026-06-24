/**
 * Auto-replenish from purchase cadence (shopping-list + recipes plan, section
 * 7.2, Phase 3). BUILD (no purchase-cadence function existed; the closest,
 * price-history.service, returns lastDate/firstDate per product but not the
 * cadence + due logic).
 *
 * Pure SQL over the holder's own eligible receipt history: for each product
 * bought on enough distinct days, derive the average gap between purchases
 * (cadence) and flag it "due" when more days have passed since the last purchase
 * than that cadence. This is data-driven from what the user ACTUALLY buys (like
 * autocomplete), never an assumption about what belongs on a list - so it
 * respects "don't assume list contents": it surfaces a card the user taps to
 * add, it never auto-adds.
 *
 * Products already on the target list are excluded so we never nudge to re-add
 * something the user has already put on it.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import type {
  ReplenishItem,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

type Sql = postgres.Sql | postgres.TransactionSql;

/** A cadence needs at least this many distinct purchase days to be meaningful. */
export const REPLENISH_MIN_PURCHASE_DAYS = 3;
/** Most overdue first; cap the card so it stays a nudge, not a second list. */
export const REPLENISH_MAX_ITEMS = 12;

interface ReplenishRow {
  prod: string;
  name: string | null;
  unit: string | null;
  last_dt: string;
  days_since: number;
  cadence_days: number;
  purchase_days: number;
}

/**
 * Products the holder is due to rebuy, most overdue first. `excludeListId`
 * drops products already on that list (so the card never duplicates the list).
 */
export async function getReplenishSuggestions(
  pgUserId: string,
  budgetId: string,
  excludeListId?: string,
  sql: Sql = defaultSql,
): Promise<ReplenishResult> {
  const rows = await sql<ReplenishRow[]>`
    WITH eligible AS (
      SELECT rli.product_canonical AS prod,
             rli.name_normalized,
             rli.unit,
             r.receipt_date::date AS dt
      FROM receipt_line_items rli
      INNER JOIN receipts r ON r.id = rli.receipt_id
      INNER JOIN budget_access ba ON ba.budget_id = rli.budget_id
      WHERE rli.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND r.parse_status = 'C'
        AND r.needs_review = false
        AND r.receipt_date IS NOT NULL
        AND rli.product_canonical IS NOT NULL
        AND rli.is_discount = false
    ),
    agg AS (
      SELECT prod,
             mode() WITHIN GROUP (ORDER BY name_normalized) AS name,
             mode() WITHIN GROUP (ORDER BY unit) AS unit,
             count(DISTINCT dt)::int AS purchase_days,
             min(dt) AS first_dt,
             max(dt) AS last_dt,
             (current_date - max(dt))::int AS days_since
      FROM eligible
      GROUP BY prod
      HAVING count(DISTINCT dt) >= ${REPLENISH_MIN_PURCHASE_DAYS}
    )
    SELECT prod, name, unit,
           to_char(last_dt, 'YYYY-MM-DD') AS last_dt,
           days_since,
           -- average gap between purchases, days
           round((last_dt - first_dt)::numeric / (purchase_days - 1))::int AS cadence_days,
           purchase_days
    FROM agg
    WHERE (last_dt - first_dt) > 0                                   -- a real interval
      AND days_since >= round((last_dt - first_dt)::numeric / (purchase_days - 1))
      ${
        excludeListId
          ? sql`AND prod NOT IN (
              SELECT product_canonical FROM shopping_list_items
              WHERE list_id = ${excludeListId}::uuid
                AND budget_id = ${budgetId}::uuid
                AND product_canonical IS NOT NULL
            )`
          : sql``
      }
    ORDER BY (days_since - round((last_dt - first_dt)::numeric / (purchase_days - 1))) DESC
    LIMIT ${REPLENISH_MAX_ITEMS}
  `;

  const items: ReplenishItem[] = rows.map((r) => ({
    prod: r.prod,
    nm: r.name ?? r.prod,
    unit: r.unit,
    lastDate: r.last_dt,
    cadenceDays: Number(r.cadence_days),
    daysSince: Number(r.days_since),
    overdueDays: Number(r.days_since) - Number(r.cadence_days),
  }));

  return { state: items.length > 0 ? 'ready' : 'empty', items };
}
