/**
 * Legacy receipt line-item facts for the SHOPPING feature (store comparison,
 * closeout price memory). Extracted verbatim from the deleted
 * `receipt-insights.compute.ts` / `receipt-insights.service.ts` when the
 * receipt REPORTS moved to the basis-aware engine
 * (`receipt-reports.compute.ts`).
 *
 * `effectivePrice` collapses a line to a single approximate number (printed
 * unit price, else total/quantity, else the line total). That is NOT valid
 * for analytics (it mixes price bases; the reports engine exists because of
 * it), but it is acceptable for shopping-list ESTIMATES, where the job is
 * "roughly what will this basket cost at store X" over the user's own recent
 * baskets and a package-level approximation is the practical unit. Do not
 * reach for this module from any report or analytics surface; use
 * `receipt-reports.compute.ts` there.
 *
 * Eligibility matches the reports engine (completed, reviewed, dated,
 * non-refund, non-duplicate; non-discount lines with a canonical product).
 */

import type postgres from 'postgres';
import { merchantRuleKey, merchantDisplayName } from './receipt-merchant-key';
import {
  displayNameResolver,
  fetchRememberedNamesByMerchant,
  type DisplayNameResolver,
} from './receipt-display-names';

export interface InsightFact {
  prod: string;
  /**
   * The name to SHOW for this line, re-derived through the budget's product
   * name memory (I.5, I9) rather than read off `name_normalized` (D-078). The
   * store comparison labels each product by the most common name across the
   * facts, so a name taken from the column would print the scanner's read of a
   * product its owner has already corrected - one product reading two ways in
   * one app. Only the LABEL moves: every price, quantity and unit below is the
   * stored one.
   */
  name: string;
  merchant: string; // normalized (grouping key)
  merchantDisplay: string;
  date: string; // 'YYYY-MM-DD'
  effPrice: number; // approximate per-line price, cents (see module doc)
  total: number; // line total, cents
  qty: number | null;
  unit: string | null;
  cur: string;
  corrected: boolean;
  rcptId: string;
}

/** Upper bound on facts pulled per build (newest first). */
export const MAX_FACT_ROWS = 50000;

/**
 * Approximate per-line price precedence: the parsed unit price when present,
 * else total/quantity, else the line total (treated as one unit).
 */
export function effectivePrice(opts: {
  unitPrice?: number | null;
  total: number;
  qty?: number | null;
}): number {
  if (opts.unitPrice != null && opts.unitPrice > 0) return opts.unitPrice;
  if (opts.qty != null && opts.qty > 0)
    return Math.round(opts.total / opts.qty);
  return opts.total;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round((s[mid - 1] + s[mid]) / 2) : s[mid];
}

export function groupBy<T>(
  items: T[],
  key: (t: T) => string,
): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function mostCommon<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let bestN = 0;
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (n > bestN) {
      bestN = n;
      best = v;
    }
  }
  return best;
}

export function dominantCurrency(facts: InsightFact[]): string {
  return mostCommon(facts.map((f) => f.cur).filter(Boolean)) ?? 'USD';
}

interface FactRow {
  product_canonical: string;
  name_normalized: string | null;
  /** The line's identity, for re-deriving its display name (I.5, D-078): the
   * printed product code, the printed line the label key comes from, and (in
   * `merchant_normalized` below) the merchant that key is only ever matched
   * inside (I7). */
  upc: string | null;
  raw_text: string | null;
  merchant_normalized: string | null;
  merchant_raw: string | null;
  receipt_date: Date;
  unit_price: number | string | null;
  total_price: number | string;
  quantity: number | string | null;
  unit: string | null;
  currency: string;
  user_corrected: boolean;
  receipt_id: string;
}

function toFact(row: FactRow, resolveName: DisplayNameResolver): InsightFact {
  const qty = row.quantity == null ? null : Number(row.quantity);
  const total = Number(row.total_price);
  const unitPrice = row.unit_price == null ? null : Number(row.unit_price);
  // Same shared derivation as the reports/residue side (E8 byte-identity):
  // a sync rule keyed on a receipt covers that receipt's facts everywhere.
  const merchant = merchantRuleKey(row.merchant_normalized, row.merchant_raw);
  const merchantDisplay =
    merchantDisplayName(row.merchant_raw, row.merchant_normalized) ||
    'Unknown store';
  return {
    prod: row.product_canonical,
    // The label the store comparison shows is this budget's own word on the
    // product (I.5, I9). The merchant passed is `merchant_normalized`, the key
    // the memory files printed labels under - NOT the grouping key derived
    // above, which collapses to the raw name when nothing normalized.
    name:
      resolveName(row.merchant_normalized, {
        upc: row.upc,
        name: row.name_normalized,
        rawText: row.raw_text,
      }) ?? row.product_canonical,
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
 * via budget_access). `productCanonical` narrows to one product.
 */
export async function fetchEligibleFacts(
  pgUserId: string,
  budgetId: string,
  sql: postgres.Sql | postgres.TransactionSql,
  productCanonical?: string,
  limit: number = MAX_FACT_ROWS,
): Promise<InsightFact[]> {
  const [rows, remembered] = await Promise.all([
    sql<FactRow[]>`
    SELECT rli.product_canonical, rli.name_normalized,
           rli.upc, rli.raw_text,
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
      AND r.adjusts_receipt_id IS NULL
      AND r.duplicate_of_receipt_id IS NULL
      AND rli.product_canonical IS NOT NULL
      AND rli.is_discount = false
      ${
        productCanonical
          ? sql`AND rli.product_canonical = ${productCanonical}`
          : sql``
      }
    ORDER BY r.receipt_date DESC, rli.line_no
    LIMIT ${limit}
  `,
    // Independent of the facts read, so it runs beside it rather than after.
    fetchRememberedNamesByMerchant(pgUserId, budgetId, sql),
  ]);
  const resolveName = displayNameResolver(remembered);
  return rows.map((row) => toFact(row, resolveName));
}
