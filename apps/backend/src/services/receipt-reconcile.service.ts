/**
 * Settlement reconciliation (receipt plan 1, section 7.7; re-pointed to itemized
 * posting in Step 3b).
 *
 * A receipt posts its actuals the itemized way (one transaction per mapped
 * tracking Item). When the bank's copy of that same purchase arrives later (a
 * slow-settling card payment, with a different descriptor/date/amount), hash
 * dedup can never catch the pair, so it would double-count. Detection finds a
 * bank charge that matches such a receipt (by total/merchant/date); confirming
 * marks the bank charge processed so it leaves the match pool (deep double-count
 * protection), without adding spend. Detection is pure deterministic code,
 * fixture-tested like the matcher; it rides the user's existing
 * match-verification step - never a new flow, never a silent merge.
 *
 * Detection predicates (ALL must hold):
 *   1. Same account.
 *   2. Bank date within [receipt date - 1 day, receipt date + 5 days].
 *   3. Amount within max($5, 5%); OR, when the receipt has no printed tip,
 *      bank amount in (total .. total * 1.30] - the tip case, flagged
 *      lower confidence.
 *   4. Merchant: normalized substring either direction, OR a learned
 *      merchant_aliases pair, OR exact-to-the-cent amount with no
 *      merchant signal.
 *   5. The bank hash is not in the receipt's dismissed list.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import { merchantComparable } from './receipt-suggest.service';
import { toNoonUtc } from './auto-resolve.deterministic';

const DAY_MS = 24 * 60 * 60 * 1000;
export const SETTLEMENT_LOOKBACK_DAYS = 30;
export const SETTLEMENT_LAG_PAST_DAYS = 1;
export const SETTLEMENT_LAG_FORWARD_DAYS = 5;
export const SETTLEMENT_AMOUNT_TOLERANCE_CENTS = 500;
export const SETTLEMENT_AMOUNT_TOLERANCE_PERCENT = 0.05;
export const SETTLEMENT_TIP_MAX_RATIO = 0.3;

export interface IncomingBankTransaction {
  hash: string;
  date: string; // ISO YYYY-MM-DD
  description: string;
  amount: number; // cents, sign-blind
  accountId?: string;
}

export interface GhostReceiptRecord {
  receiptId: string;
  merchantNormalized: string | null;
  merchantRaw: string | null;
  receiptDate: Date;
  totalCents: number;
  tipCents: number | null;
  accountId: string | null;
  dismissedHashes: string[];
  thumbnailPath: string | null;
}

export interface SettlementCandidate {
  receiptId: string;
  receiptMerchant: string | null;
  receiptDate: string;
  receiptTotal: number;
  bankHash: string;
  bankDescription: string;
  bankDate: string;
  bankAmount: number;
  /** Positive when the bank amount exceeds the receipt total (tip case). */
  tipDelta: number;
  lowConfidence: boolean;
}

/** Pure pair predicate (fixture-tested). */
export function matchSettlementPair(
  ghost: GhostReceiptRecord,
  bank: IncomingBankTransaction,
  aliasPairs: Array<{ receiptMerchant: string; bankDescriptor: string }>,
): SettlementCandidate | null {
  // 5. dismissed
  if (ghost.dismissedHashes.includes(bank.hash)) return null;
  // 1. same account (when both sides know it; an itemized receipt may not carry
  // a payment account, so skip rather than reject in that case)
  if (bank.accountId && ghost.accountId && bank.accountId !== ghost.accountId) {
    return null;
  }

  // 2. settlement lag window
  const receiptDay = toNoonUtc(ghost.receiptDate).getTime();
  const bankDay = toNoonUtc(new Date(`${bank.date}T12:00:00Z`)).getTime();
  if (
    bankDay < receiptDay - SETTLEMENT_LAG_PAST_DAYS * DAY_MS ||
    bankDay > receiptDay + SETTLEMENT_LAG_FORWARD_DAYS * DAY_MS
  ) {
    return null;
  }

  // 3. amount: standard tolerance, or the tip window
  const bankAbs = Math.abs(bank.amount);
  const totalAbs = Math.abs(ghost.totalCents);
  const tolerance = Math.max(
    SETTLEMENT_AMOUNT_TOLERANCE_CENTS,
    Math.round(totalAbs * SETTLEMENT_AMOUNT_TOLERANCE_PERCENT),
  );
  const withinStandard = Math.abs(bankAbs - totalAbs) <= tolerance;
  const tipEligible =
    (ghost.tipCents === null || ghost.tipCents === 0) &&
    bankAbs > totalAbs &&
    bankAbs <= Math.round(totalAbs * (1 + SETTLEMENT_TIP_MAX_RATIO));
  if (!withinStandard && !tipEligible) return null;

  // 4. merchant signal
  const merchant = ghost.merchantNormalized
    ? merchantComparable(ghost.merchantNormalized)
    : '';
  const descriptor = merchantComparable(bank.description);
  const substringMatch =
    merchant.length >= 3 &&
    descriptor.length >= 3 &&
    (descriptor.includes(merchant) || merchant.includes(descriptor));
  const aliasMatch = aliasPairs.some(
    (pair) =>
      merchantComparable(pair.receiptMerchant) === merchant &&
      merchantComparable(pair.bankDescriptor) === descriptor,
  );
  const exactAmountNoMerchant = !merchant && bankAbs === totalAbs;
  if (!substringMatch && !aliasMatch && !exactAmountNoMerchant) return null;

  return {
    receiptId: ghost.receiptId,
    receiptMerchant: ghost.merchantRaw,
    receiptDate: toNoonUtc(ghost.receiptDate).toISOString().split('T')[0],
    receiptTotal: totalAbs,
    bankHash: bank.hash,
    bankDescription: bank.description,
    bankDate: bank.date,
    bankAmount: bankAbs,
    tipDelta: Math.max(0, bankAbs - totalAbs),
    lowConfidence: !withinStandard && tipEligible,
  };
}

/**
 * Detection over the budget's receipts that posted itemized transactions
 * (bounded: 30-day lookback; account derived from the receipt's payment account).
 */
export async function detectSettlementCandidates(
  pgUserId: string,
  budgetId: string,
  incoming: IncomingBankTransaction[],
  sql: postgres.Sql | postgres.TransactionSql = defaultSql,
): Promise<SettlementCandidate[]> {
  if (incoming.length === 0) return [];

  const ghosts = await sql<
    Array<{
      id: string;
      merchant_normalized: string | null;
      merchant_raw: string | null;
      receipt_date: Date;
      total_amount: number;
      tip_amount: number | null;
      dismissed_reconciliation_hashes: string[];
      thumbnail_path: string | null;
      account_id: string | null;
    }>
  >`
    SELECT r.id, r.merchant_normalized, r.merchant_raw, r.receipt_date,
           r.total_amount, r.tip_amount, r.dismissed_reconciliation_hashes,
           r.thumbnail_path,
           -- "Paid from" was removed; receipts no longer carry an account, so the
           -- account guard below is inert (a receipt ghost matches on any account).
           NULL::uuid AS account_id
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    WHERE r.budget_id = ${budgetId}::uuid
      AND r.total_amount IS NOT NULL
      AND r.receipt_date >= NOW() - make_interval(days => ${SETTLEMENT_LOOKBACK_DAYS})
      AND EXISTS (
        SELECT 1 FROM transactions t
        WHERE t.budget_id = r.budget_id AND t.receipt_id = r.id
      )
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;
  if (ghosts.length === 0) return [];

  const aliasRows = await sql<
    Array<{ receipt_merchant: string; bank_descriptor: string }>
  >`
    SELECT ma.receipt_merchant, ma.bank_descriptor FROM merchant_aliases ma
    WHERE ma.budget_id = ${budgetId}::uuid
  `;
  const aliasPairs = aliasRows.map((row) => ({
    receiptMerchant: row.receipt_merchant,
    bankDescriptor: row.bank_descriptor,
  }));

  const candidates: SettlementCandidate[] = [];
  for (const ghost of ghosts) {
    const record: GhostReceiptRecord = {
      receiptId: ghost.id,
      merchantNormalized: ghost.merchant_normalized,
      merchantRaw: ghost.merchant_raw,
      receiptDate: ghost.receipt_date,
      totalCents: Number(ghost.total_amount),
      tipCents: ghost.tip_amount === null ? null : Number(ghost.tip_amount),
      accountId: ghost.account_id,
      dismissedHashes: ghost.dismissed_reconciliation_hashes ?? [],
      thumbnailPath: ghost.thumbnail_path,
    };
    for (const bank of incoming) {
      const candidate = matchSettlementPair(record, bank, aliasPairs);
      if (candidate) candidates.push(candidate);
    }
  }
  return candidates;
}
