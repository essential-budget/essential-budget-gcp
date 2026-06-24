/**
 * Refund detection service (Plan 5 Phase 2, R7): the DB layer around the pure
 * `receipt-refund-detect` heuristic. Loads a budget's parsed receipts as
 * detector rows (one indexed query, line flags aggregated in SQL), then runs
 * the pure matcher so the app can:
 *
 * - offer a one-tap proposed link on an unlinked refund (per-receipt), and
 * - surface "N possible refunds not accounted for" on the tax report.
 *
 * R5 invariant: this only PROPOSES. Nothing here links or decides tax; the
 * user confirms via the existing setAdjusts mutation.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import {
  detectRefundProposals,
  selectUnlinkedDeductibleRefunds,
  type RefundDetectReceipt,
} from './receipt-refund-detect';

/** Detector input plus the raw merchant for human-facing prompts (the matcher
 * itself keys on the normalized merchant). */
export interface RefundDetectRow extends RefundDetectReceipt {
  merchantRaw: string | null;
}

/** The resolved proposal returned for a single unlinked refund: the original
 * it most likely adjusts, described well enough to ask "apply it?". */
export interface ResolvedRefundSuggestion {
  originalId: string;
  merchant: string | null; // the ORIGINAL purchase's display merchant
  date: string | null; // the original's date (ISO yyyy-mm-dd)
  totalCents: number | null; // the original's printed total
}

/** One row of the tax report's "possible refunds not accounted for" list. */
export interface UnlinkedRefundSuggestion {
  refundId: string;
  merchant: string | null; // the refund receipt's display merchant
  refundDate: string | null;
  originalId: string;
  originalMerchant: string | null;
  originalDate: string | null;
}

interface DetectRowSql {
  id: string;
  merchant_normalized: string | null;
  merchant_raw: string | null;
  receipt_date: Date | null;
  total_amount: number | null;
  adjusts_receipt_id: string | null;
  line_count: string;
  discount_line_count: string;
  deductible_line_count: string;
}

const isoDateOf = (d: Date | null): string | null =>
  d ? new Date(d).toISOString().split('T')[0] : null;

/**
 * All completed receipts in the budget as detector rows. `refundShaped` is
 * derived here (the pure matcher takes the caller's flags): a printed negative
 * total OR every line item is a credit (`is_discount`) - the Phase 0 parser
 * tags returns/credits/prorations as credits. RLS via the budget_access join.
 */
export async function loadRefundDetectReceipts(
  pgUserId: string,
  budgetId: string,
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
): Promise<RefundDetectRow[]> {
  const rows = await sql<DetectRowSql[]>`
    SELECT r.id, r.merchant_normalized, r.merchant_raw, r.receipt_date,
           r.total_amount, r.adjusts_receipt_id,
           COUNT(rli.id) AS line_count,
           COUNT(rli.id) FILTER (WHERE rli.is_discount) AS discount_line_count,
           COUNT(rli.id) FILTER (WHERE rli.is_tax_deductible)
             AS deductible_line_count
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    LEFT JOIN receipt_line_items rli
      ON rli.receipt_id = r.id AND rli.budget_id = r.budget_id
    WHERE r.budget_id = ${budgetId}::uuid
      AND r.parse_status = 'C'
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
    GROUP BY r.id, r.merchant_normalized, r.merchant_raw, r.receipt_date,
             r.total_amount, r.adjusts_receipt_id
  `;

  return rows.map((row) => {
    const lineCount = Number(row.line_count);
    const discountCount = Number(row.discount_line_count);
    const total = row.total_amount;
    return {
      id: row.id,
      merchantNormalized: row.merchant_normalized ?? '',
      merchantRaw: row.merchant_raw,
      date: isoDateOf(row.receipt_date),
      totalCents: total,
      refundShaped:
        (total !== null && total < 0) ||
        (lineCount > 0 && discountCount === lineCount),
      isLinkedRefund: row.adjusts_receipt_id !== null,
      hasDeductibleLines: Number(row.deductible_line_count) > 0,
    };
  });
}

/**
 * The proposed original for one unlinked refund, or null when the receipt is
 * not refund-shaped, already linked, or has no confident match. Loads the
 * budget once and runs the pure matcher (deterministic).
 */
export async function detectRefundProposalForReceipt(
  pgUserId: string,
  budgetId: string,
  receiptId: string,
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
): Promise<ResolvedRefundSuggestion | null> {
  const rows = await loadRefundDetectReceipts(pgUserId, budgetId, sql);
  const proposal = detectRefundProposals(rows).find(
    (p) => p.refundId === receiptId,
  );
  if (!proposal) return null;
  const original = rows.find((r) => r.id === proposal.originalId);
  if (!original) return null;
  return {
    originalId: original.id,
    merchant: original.merchantRaw,
    date: original.date,
    totalCents: original.totalCents,
  };
}

/**
 * The tax report's unlinked-refund surface for a year: the deductible,
 * in-year proposals (pure `selectUnlinkedDeductibleRefunds`) resolved to
 * display merchants from the same rows.
 */
export function buildUnlinkedRefundSurface(
  rows: RefundDetectRow[],
  year: number,
): UnlinkedRefundSuggestion[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return selectUnlinkedDeductibleRefunds(rows, year).map((proposal) => {
    const refund = byId.get(proposal.refundId);
    const original = byId.get(proposal.originalId);
    return {
      refundId: proposal.refundId,
      merchant: refund?.merchantRaw ?? null,
      refundDate: refund?.date ?? null,
      originalId: proposal.originalId,
      originalMerchant: original?.merchantRaw ?? null,
      originalDate: original?.date ?? null,
    };
  });
}
