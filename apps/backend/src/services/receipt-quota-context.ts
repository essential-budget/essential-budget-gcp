/**
 * Live receipt scan-quota resolution (Plan 3 B-4): wires the pure quota policy
 * (receipt-quota.ts) to the subscription service and the usage ledger. Kept
 * separate from the pure module so that one stays DB-free and unit-testable.
 */

import { createSubscriptionService } from '../lib/services/subscription.service';
import type { createReceiptRepository } from '../repositories';
import {
  anniversaryWindowStart,
  monthStartUTC,
  RECEIPT_QUOTA_FREE_MONTHLY,
} from './receipt-quota';

/**
 * The caller's scan allowance right now.
 *
 * FREE users get RECEIPT_QUOTA_FREE_MONTHLY scans (a numeric count cap) against
 * a window anchored to their SIGN-UP day each month (Plan 2 decision 10): the
 * count is the on-ramp, and the upload INSERT enforces it atomically. The
 * window counts ALL consuming (P/C) scans since its start regardless of the
 * tier they were made under, so a user who scanned heavily as premium and then
 * downgrades does not get a fresh 5.
 *
 * PREMIUM users have NO count cap (`limit: null`): their scanning is bounded by
 * the shared monthly AI dollar budget (MONTHLY_AI_BUDGET_CENTS), which receipt
 * scans, recipe scans, and general AI all draw from. The calendar-month
 * `windowStart` is still returned for the (unused-for-gating) usage count.
 * `now` is injectable for deterministic tests.
 */
export async function getQuotaContext(
  pgUserId: string,
  receiptRepository: ReturnType<typeof createReceiptRepository>,
  now: Date = new Date(),
): Promise<{
  /** Monthly scan count cap (free), or null when there is no count cap (premium). */
  limit: number | null;
  windowStart: Date | null;
  isPremium: boolean;
}> {
  const status =
    await createSubscriptionService().getSubscriptionStatus(pgUserId);
  if (!status.isPremium) {
    // Free allowance resets on the user's sign-up day each month. Fall back to
    // the calendar month only if the signup date is somehow unavailable.
    const signupDate = await receiptRepository.getScannerSignupDate(pgUserId);
    return {
      limit: RECEIPT_QUOTA_FREE_MONTHLY,
      windowStart: signupDate
        ? anniversaryWindowStart(signupDate, now)
        : monthStartUTC(now),
      isPremium: false,
    };
  }

  // Premium: no count cap; bounded by the shared AI dollar budget. The
  // calendar-month window aligns the usage count with that budget's window.
  return {
    limit: null,
    windowStart: monthStartUTC(now),
    isPremium: true,
  };
}
