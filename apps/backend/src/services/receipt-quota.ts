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
 * bank sync).
 */
export const RECEIPT_QUOTA_FREE_MONTHLY = 5;

/** First instant (UTC) of the calendar month containing `now`. Premium uses
 * this to align its usage count with the shared monthly AI dollar budget. */
export function monthStartUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * First instant of the FREE user's current monthly allowance window, anchored
 * to their SIGN-UP day-of-month rather than the calendar 1st (owner decision
 * 2026-06-13): the free scan allowance resets on the same day each month the
 * user signed up. Returns the most recent such anchor at or before `now`.
 *
 * The signup day is clamped to the target month's length, so a user who signed
 * up on the 31st resets on the 30th in a 30-day month and the 28th/29th in
 * February. All math is UTC, consistent with monthStartUTC.
 */
export function anniversaryWindowStart(signupDate: Date, now: Date): Date {
  const signupDay = signupDate.getUTCDate();
  // Days in (year, month): day 0 of the next month is the last day of this one.
  const clampedDay = (year: number, month: number): number =>
    Math.min(signupDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());

  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const thisMonthAnchor = new Date(Date.UTC(y, m, clampedDay(y, m)));
  if (thisMonthAnchor.getTime() <= now.getTime()) return thisMonthAnchor;
  // The reset day has not arrived yet this month; the window opened last month.
  return new Date(Date.UTC(y, m - 1, clampedDay(y, m - 1)));
}
