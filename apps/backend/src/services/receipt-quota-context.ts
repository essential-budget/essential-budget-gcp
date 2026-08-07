/**
 * Live receipt scan-quota resolution (Plan 3 B-4): wires the pure quota policy
 * (receipt-quota.ts) to the subscription service and the usage ledger. Kept
 * separate from the pure module so that one stays DB-free and unit-testable.
 */

import { createSubscriptionService } from '../lib/services/subscription.service';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { freeScanLimit } from './receipt-quota';

/**
 * The caller's scan allowance right now.
 *
 * FREE users get RECEIPT_QUOTA_FREE_MONTHLY scans (a numeric count cap): the
 * count is the on-ramp, and the upload INSERT enforces it atomically. The
 * window counts ALL consuming (P/C) scans since its start regardless of the
 * tier they were made under, so a user who scanned heavily as premium and then
 * downgrades does not get a fresh 5.
 *
 * PREMIUM users have NO count cap (`limit: null`): their scanning is bounded by
 * the shared monthly AI dollar budget (MONTHLY_AI_BUDGET_CENTS), which receipt
 * scans, recipe scans, and general AI all draw from.
 *
 * Both tiers use the SAME window: the anniversary window from
 * `AIUsageRepository.getAllowanceWindow` (owner rule 2026-07-29, defect log
 * D-002/D-003), anchored to the premium activation day and falling back to
 * the signup day for never-premium users. That keeps the free count and the
 * premium dollar budget rolling over on the same day.
 * `now` is injectable for deterministic tests.
 */
export async function getQuotaContext(
  pgUserId: string,
  now: Date = new Date(),
): Promise<{
  /** Monthly scan count cap (free), or null when there is no count cap (premium). */
  limit: number | null;
  windowStart: Date | null;
  isPremium: boolean;
}> {
  const [status, window] = await Promise.all([
    createSubscriptionService().getSubscriptionStatus(pgUserId),
    createAIUsageRepository().getAllowanceWindow(pgUserId, now),
  ]);

  return {
    limit: status.isPremium ? null : freeScanLimit(window.anchor, window.start),
    windowStart: window.start,
    isPremium: status.isPremium,
  };
}
