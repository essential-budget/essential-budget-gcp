/**
 * Receipt scan quota policy.
 *
 * FREE users get RECEIPT_QUOTA_FREE_MONTHLY scans per window (the on-ramp).
 * PREMIUM has no count cap; premium scanning is bounded by the shared monthly
 * AI dollar budget (MONTHLY_AI_BUDGET_CENTS) instead, so there is no premium
 * count constant here.
 *
 * This module is PURE (no DB imports) so the policy is unit-testable in
 * isolation. The live wiring (subscription + ledger) lives in
 * receipt-quota-context.ts (getQuotaContext).
 */

/**
 * Free scans per calendar month (Plan 2 decision 10). This is a DIAL: tighter
 * means more conversion pressure but thinner recaps and less community data;
 * loosen toward 7-10 if virality or contributor density underperform. Counted
 * per SCANNER (7.8) via the receipt_scan_usage ledger ('P' reserves, 'C'
 * consumes, 'F' releases), enforced atomically inside the upload INSERT. The
 * scan-cap 429 is the primary conversion surface (upgrade to scan more + live
 * bank sync). The VALUE lives in packages/shared (one definition serves this
 * enforcement and the mobile plan captions, D12); re-exported here so every
 * existing backend import keeps working.
 */
export {
  RECEIPT_QUOTA_FREE_MONTHLY,
  RECEIPT_QUOTA_FREE_FIRST_MONTH,
} from '@my-eb-app/shared';

import {
  RECEIPT_QUOTA_FREE_MONTHLY as FREE_MONTHLY,
  RECEIPT_QUOTA_FREE_FIRST_MONTH as FREE_FIRST_MONTH,
} from '@my-eb-app/shared';

/**
 * The free tier's scan cap for the current allowance window (owner
 * 2026-08-07): the FIRST anniversary window after sign-up gets the
 * first-month boost, every later window the standard monthly cap. The first
 * window is the one that still contains the allowance anchor (sign-up day,
 * or premium activation day for once-premium users); every later window
 * starts after it. A missing anchor never gets the boost.
 */
export function freeScanLimit(anchor: Date | null, windowStart: Date): number {
  const isFirstWindow = anchor !== null && anchor >= windowStart;
  return isFirstWindow ? FREE_FIRST_MONTH : FREE_MONTHLY;
}

/**
 * Window math lives in utils/anniversary-window.ts since the AI budget moved
 * to the same anniversary windows (owner rule 2026-07-29): the anchor is the
 * premium activation day, falling back to the signup day for never-premium
 * users. Re-exported here for this module's original free-scan callers. The
 * anchor day is clamped to short months (a 31st anchor resets on Feb 28/29).
 */
export {
  anniversaryWindowStart,
  monthStartUTC,
} from '../utils/anniversary-window';
