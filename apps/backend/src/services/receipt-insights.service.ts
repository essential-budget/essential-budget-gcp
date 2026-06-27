/**
 * Receipt insight engine - receipt Plan 2, Phase 2.0a.
 *
 * RLS-scoped fetch of the user's eligible line-item facts plus orchestration
 * of the pure computations in `receipt-insights.compute.ts`. No new tables:
 * everything derives at query time from `receipt_line_items` joined to
 * `receipts`, exactly like the tax report.
 *
 * Eligibility (the B-3 hard rule) lives in ONE place - `fetchFacts` - so every
 * insight sees the same set: only completed (`parse_status = 'C'`),
 * NOT-needs-review receipts with a date contribute. Held ('H'), failed ('F'),
 * pending ('P'), and needs-review rows are excluded before any math runs.
 * Discount lines and lines without a canonical product never count.
 *
 * The query is bounded (`MAX_FACT_ROWS`, newest first) so a heavy multi-year
 * backfill cannot pull an unbounded set into memory; for the personal scale
 * this targets (occasional scanners) it returns everything. Pushing the
 * aggregation into SQL is a future optimization if power-user dashboards get
 * slow - the compute layer stays the tested source of truth either way.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import {
  effectivePrice,
  buildDashboard,
  computeProductDetail,
  type InsightFact,
} from './receipt-insights.compute';
import { computeRecap } from './receipt-recap.compute';
import type {
  ReceiptInsightsDashboard,
  ReceiptProductDetail,
  ReceiptRecap,
  RecapPeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** Upper bound on line-item facts pulled per dashboard build (newest first). */
export const MAX_FACT_ROWS = 50000;

interface FactRow {
  product_canonical: string;
  name_normalized: string | null;
  merchant_normalized: string | null;
  merchant_raw: string | null;
  receipt_date: Date;
  unit_price: number | null;
  total_price: number | string;
  quantity: number | string | null;
  unit: string | null;
  currency: string;
  user_corrected: boolean;
  receipt_id: string;
}

function toFact(row: FactRow): InsightFact {
  const qty = row.quantity == null ? null : Number(row.quantity);
  const total = Number(row.total_price);
  const unitPrice = row.unit_price == null ? null : Number(row.unit_price);
  const merchant = (row.merchant_normalized ?? row.merchant_raw ?? '').trim();
  const merchantDisplay =
    (row.merchant_raw ?? row.merchant_normalized ?? '').trim() ||
    'Unknown store';
  return {
    prod: row.product_canonical,
    name: row.name_normalized ?? row.product_canonical,
    merchant,
    merchantDisplay,
    date: new Date(row.receipt_date).toISOString().slice(0, 10),
    effPrice: effectivePrice({ unitPrice, total, qty }),
    total,
    qty,
    unit: row.unit,
    cur: row.currency,
    corrected: row.user_corrected,
    rcptId: row.receipt_id,
  };
}

/**
 * Eligible line-item facts for a budget, RLS-scoped to a member (read access
 * via budget_access, like every other receipt read). `productCanonical`
 * narrows to one product for the detail page.
 */
export async function fetchEligibleFacts(
  pgUserId: string,
  budgetId: string,
  sql: postgres.Sql | postgres.TransactionSql,
  productCanonical?: string,
  limit: number = MAX_FACT_ROWS,
): Promise<InsightFact[]> {
  const rows = await sql<FactRow[]>`
    SELECT rli.product_canonical, rli.name_normalized,
           r.merchant_normalized, r.merchant_raw, r.receipt_date,
           rli.unit_price, rli.total_price, rli.quantity, rli.unit,
           r.currency, r.user_corrected, r.id AS receipt_id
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
      ${
        productCanonical
          ? sql`AND rli.product_canonical = ${productCanonical}`
          : sql``
      }
    ORDER BY r.receipt_date DESC, rli.line_no
    LIMIT ${limit}
  `;
  return rows.map(toFact);
}

/** The Insights dashboard payload. Decision 10: personal analytics are FREE for
 * everyone, so `tier` does NOT gate any card - it is passed through to the
 * payload only as a conversion-telemetry signal (who is viewing). `limit` is
 * injectable for tests; production uses the MAX_FACT_ROWS cap. */
export async function buildReceiptInsights(
  pgUserId: string,
  budgetId: string,
  tier: 'free' | 'premium',
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
  limit: number = MAX_FACT_ROWS,
): Promise<ReceiptInsightsDashboard> {
  const facts = await fetchEligibleFacts(
    pgUserId,
    budgetId,
    sql,
    undefined,
    limit,
  );
  return buildDashboard(facts, tier);
}

/**
 * A Year/Month in Receipts recap (Plan 2, Phase 2.0c), computed ON DEMAND from
 * the same RLS-scoped eligible facts the dashboard uses (newest-first, capped).
 * Decision 10: recaps are FREE for everyone (they are the shareable, viral
 * acquisition artifact), so the full payload is always computed; `tier` is
 * passed through only as a telemetry signal, not as a gate. No new tables; the
 * client caches the result (a closed past period never changes).
 */
export async function buildReceiptRecap(
  pgUserId: string,
  budgetId: string,
  period: RecapPeriod,
  key: string,
  tier: 'free' | 'premium',
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
  limit: number = MAX_FACT_ROWS,
): Promise<ReceiptRecap> {
  const facts = await fetchEligibleFacts(
    pgUserId,
    budgetId,
    sql,
    undefined,
    limit,
  );
  return computeRecap(facts, period, key, tier);
}

/** Per-product detail page payload, or null if the product has no eligible
 * purchases for this user. */
export async function buildReceiptProductDetail(
  pgUserId: string,
  budgetId: string,
  productCanonical: string,
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
  limit: number = MAX_FACT_ROWS,
): Promise<ReceiptProductDetail | null> {
  const facts = await fetchEligibleFacts(
    pgUserId,
    budgetId,
    sql,
    productCanonical,
    limit,
  );
  return computeProductDetail(facts);
}
