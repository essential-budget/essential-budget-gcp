/**
 * Live receipt scan-quota resolution: wires the pure quota policy
 * (receipt-quota.ts) to the subscription service and the per-user grant
 * epoch. Kept separate from the pure module so that one stays DB-free and
 * unit-testable.
 */

import { createSubscriptionService } from '../lib/services/subscription.service';
import { createUserRepository } from '../repositories/user.repository';
import {
  RECEIPT_QUOTA_FREE_LIFETIME,
  RECEIPT_SCAN_ATTEMPT_CAP_FREE,
} from './receipt-quota';

/**
 * Test seam (the receiptBudgetApplyDeps pattern): unit tests swap the
 * factories directly instead of mock.module, which is process-global and
 * leaks across the pinned-order unit suite (D-034/D-035). The defaults are
 * WRAPPERS (not captured references) so the live import bindings resolve at
 * call time - a bare reference here would freeze the real factory and bypass
 * a mock.module rewire from a route-level suite.
 */
export const receiptQuotaContextDeps = {
  createSubscriptionService: (() =>
    createSubscriptionService()) as typeof createSubscriptionService,
  createUserRepository: (() =>
    createUserRepository()) as typeof createUserRepository,
};

/**
 * The caller's scan allowance right now (v2 pricing, D1/D3).
 *
 * FREE users hold ONE lifetime grant: RECEIPT_QUOTA_FREE_LIFETIME scans and
 * RECEIPT_SCAN_ATTEMPT_CAP_FREE parse attempts, counted from the grant epoch
 * (users.free_scan_grant_at) against the receipt_scan_usage ledger. Nothing
 * refreshes; the upload INSERT enforces both caps atomically. Scans made
 * while the user was premium still count (their ledger rows sit after the
 * grant epoch), so a downgrade never refreshes the free allowance.
 *
 * PREMIUM users have NO count cap (`limit: null`): their scanning is bounded
 * by the shared monthly AI budget (MONTHLY_AI_BUDGET_CENTS), which receipt
 * scans, recipe scans, and general AI all draw from.
 */
export async function getQuotaContext(pgUserId: string): Promise<{
  /** Lifetime scan count cap (free), or null when there is no count cap (premium). */
  limit: number | null;
  /** Lifetime parse-attempt cap (free), or null for premium. */
  attemptLimit: number | null;
  /** Grant epoch: ledger rows at/after it count. Null for premium (unused)
   * or a missing grant (then everything counts - the conservative fallback). */
  grantAt: Date | null;
  isPremium: boolean;
}> {
  const [status, grantAt] = await Promise.all([
    receiptQuotaContextDeps
      .createSubscriptionService()
      .getSubscriptionStatus(pgUserId),
    receiptQuotaContextDeps.createUserRepository().getFreeScanGrantAt(pgUserId),
  ]);

  if (status.isPremium) {
    return { limit: null, attemptLimit: null, grantAt: null, isPremium: true };
  }
  return {
    limit: RECEIPT_QUOTA_FREE_LIFETIME,
    attemptLimit: RECEIPT_SCAN_ATTEMPT_CAP_FREE,
    grantAt,
    isPremium: false,
  };
}
