/**
 * Anniversary-anchored monthly windows.
 *
 * Owner rule (2026-07-29, defect log D-002/D-003): every monthly allowance in
 * the app resets on the user's anchor day-of-month, not the calendar 1st. The
 * anchor is the day Premium was first activated (the billing anniversary),
 * falling back to the account signup day for users who have never had
 * Premium. The AI dollar budget, the token backstop, and the free receipt
 * scan count all share this window shape; `AIUsageRepository.getAllowanceWindow`
 * resolves the anchor date itself.
 *
 * Moved from receipt-quota.ts (which still re-exports
 * `anniversaryWindowStart` for its original free-scan use) when the AI budget
 * switched from calendar months to the same anniversary windows.
 *
 * This module is PURE (no DB imports); all math is UTC.
 */

/** First instant (UTC) of the calendar month containing `now`; the fallback
 * window start when no anchor date exists at all. */
export function monthStartUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Day-of-month clamp: an anchor on the 31st resets on the 30th in a 30-day
 * month and the 28th/29th in February. */
function clampedAnchorDay(
  anchorDay: number,
  year: number,
  month: number,
): number {
  // Day 0 of the next month is the last day of this one.
  return Math.min(
    anchorDay,
    new Date(Date.UTC(year, month + 1, 0)).getUTCDate(),
  );
}

/**
 * First instant of the current monthly window: the most recent monthly
 * anniversary of `anchorDate` at or before `now`.
 */
export function anniversaryWindowStart(anchorDate: Date, now: Date): Date {
  const anchorDay = anchorDate.getUTCDate();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const thisMonthAnchor = new Date(
    Date.UTC(y, m, clampedAnchorDay(anchorDay, y, m)),
  );
  if (thisMonthAnchor.getTime() <= now.getTime()) return thisMonthAnchor;
  // The reset day has not arrived yet this month; the window opened last month.
  return new Date(Date.UTC(y, m - 1, clampedAnchorDay(anchorDay, y, m - 1)));
}

/**
 * First instant of the NEXT monthly window: the first monthly anniversary of
 * `anchorDate` strictly after `now`. This is the moment the current window's
 * allowance resets, used for "resets in N days" copy and reset dates.
 */
export function anniversaryWindowEnd(anchorDate: Date, now: Date): Date {
  const anchorDay = anchorDate.getUTCDate();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const thisMonthAnchor = new Date(
    Date.UTC(y, m, clampedAnchorDay(anchorDay, y, m)),
  );
  if (thisMonthAnchor.getTime() > now.getTime()) return thisMonthAnchor;
  return new Date(Date.UTC(y, m + 1, clampedAnchorDay(anchorDay, y, m + 1)));
}

/**
 * Pick the allowance anchor from a user's dates: the earliest premium
 * activation (subscription row creation or a manual premium grant, mirroring
 * subscription.service's derivePremiumSince), else the account signup date
 * for never-premium users, else null.
 */
export function resolveAllowanceAnchor(dates: {
  signupAt: Date | null;
  premiumAt: Date | null;
  manualPremiumSetAt: Date | null;
}): Date | null {
  const premiumCandidates = [dates.premiumAt, dates.manualPremiumSetAt]
    .filter((d): d is Date => d instanceof Date)
    .sort((a, b) => a.getTime() - b.getTime());
  return premiumCandidates[0] ?? dates.signupAt ?? null;
}
