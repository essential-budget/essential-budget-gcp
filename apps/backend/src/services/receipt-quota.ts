/**
 * Receipt scan quota policy (v2 pricing, D1/D3).
 *
 * FREE users hold ONE lifetime grant: RECEIPT_QUOTA_FREE_LIFETIME scans and
 * RECEIPT_SCAN_ATTEMPT_CAP_FREE parse attempts, counted from the per-user
 * grant epoch (users.free_scan_grant_at, migration 125) against the
 * receipt_scan_usage ledger. Nothing refreshes monthly and there is no
 * first-month boost (both retired 2026-08-08).
 *
 * - A SCAN is a ledger row in ('P','C'): reserved or consumed. A failed parse
 *   ('F') releases its scan slot.
 * - An ATTEMPT is a ledger row in ('P','C','F'): every parse try, including
 *   failures. A discarded unreadable photo consumes an attempt but not a
 *   scan; the attempt cap bounds the free tier's real AI spend (D3).
 * - Held rows ('H') never parsed, so they consume neither.
 *
 * PREMIUM has no count cap; premium scanning is bounded by the shared monthly
 * AI budget (MONTHLY_AI_BUDGET_CENTS) instead, so there is no premium count
 * constant here.
 *
 * This module is PURE (no DB imports) so the policy is unit-testable in
 * isolation. The live wiring (subscription + grant epoch) lives in
 * receipt-quota-context.ts (getQuotaContext); the atomic enforcement lives in
 * the upload INSERT guard (receipt.repository.create).
 *
 * The VALUES live in packages/shared (one definition serves this enforcement
 * and the mobile plan captions); re-exported here so backend imports keep one
 * import path.
 */

export {
  RECEIPT_QUOTA_FREE_LIFETIME,
  RECEIPT_SCAN_ATTEMPT_CAP_FREE,
} from '@my-eb-app/shared';

import {
  RECEIPT_QUOTA_FREE_LIFETIME as FREE_LIFETIME,
  RECEIPT_SCAN_ATTEMPT_CAP_FREE as FREE_ATTEMPT_CAP,
} from '@my-eb-app/shared';

/**
 * Why a free scan is refused, or null when it is allowed.
 *
 * 'scans' wins when both caps are exhausted: the scan cap is the conversion
 * surface ("you used your 10"), and the attempt cap is only the backstop for
 * failure loops, so the user-facing reason stays the meaningful one.
 */
export type FreeScanRefusal = 'scans' | 'attempts' | null;

export function freeScanRefusal(
  scansUsed: number,
  attemptsUsed: number,
): FreeScanRefusal {
  if (scansUsed >= FREE_LIFETIME) return 'scans';
  if (attemptsUsed >= FREE_ATTEMPT_CAP) return 'attempts';
  return null;
}
