/**
 * Promotional Grant Planning (pure)
 *
 * Decision logic for a manual/admin promotional credit grant, kept free of any
 * database, Redis, or other IO imports so it can be unit-tested directly. The
 * IO orchestration (transaction, audit write, SSE) lives in
 * creditsService.grantPromotionalCredits, which calls buildPromotionalGrantPlan
 * to produce the exact records to persist.
 */

import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import type { CreateCreditPackParams } from '../repositories/credit-pack.repository';
import type { AuditLogParams } from '../repositories/financial-audit.repository';

export interface GrantPromotionalCreditsParams {
  pgUserId: string;
  firebaseUid: string;  // Required for SSE routing
  userEmail: string;
  credits: number;
  reason: string;       // Audit trail: why these credits were granted
  grantedBy?: string;   // Who ran the grant (admin/operator identifier) for the audit trail
}

export interface PromotionalGrantPlan {
  pack: CreateCreditPackParams;
  /** Audit params minus creditPackId, which is only known after the pack row is created. */
  audit: Omit<AuditLogParams, 'creditPackId'>;
}

/**
 * Validate a promotional grant and build the credit-pack + audit-log records.
 *
 * @param currentTotal The user's current active credit balance (for the ceiling check).
 * @param now          Millisecond timestamp used to build a unique transactionId.
 * @throws if the amount is not a positive integer, or the grant would push the
 *         user past CREDIT_CONSTANTS.MAX_BALANCE.
 */
export function buildPromotionalGrantPlan(
  params: GrantPromotionalCreditsParams,
  currentTotal: number,
  now: number,
): PromotionalGrantPlan {
  if (!Number.isInteger(params.credits) || params.credits <= 0) {
    throw new Error('Credit amount must be a positive integer');
  }

  // Enforce the same balance ceiling as purchases. This intentionally does NOT
  // consult the purchase blocklist: an admin grant is a deliberate action,
  // whereas the blocklist gates self-serve purchases.
  if (currentTotal + params.credits > CREDIT_CONSTANTS.MAX_BALANCE) {
    throw new Error(
      `Grant would exceed maximum balance of ${CREDIT_CONSTANTS.MAX_BALANCE.toLocaleString()} credits. ` +
        `User currently holds ${currentTotal.toLocaleString()}.`
    );
  }

  return {
    pack: {
      userId: params.pgUserId,
      userEmail: params.userEmail,
      creditsPurchased: params.credits,
      priceId: 'manual_grant',
      amountPaid: 0,
      currency: 'USD',
      transactionId: `promo_${params.pgUserId}_${now}`,
      source: 'promotion',
    },
    audit: {
      userId: params.pgUserId,
      userEmail: params.userEmail,
      eventType: 'credits_granted_promotion',
      // Record $0 explicitly: we know with certainty no money moved. NULL is
      // reserved for "amount not captured" (e.g. processRefund, where the
      // webhook doesn't carry the figure), so 0 is the more precise value.
      // Matches credits_granted_premium_signup, the closest sibling event.
      // The financial-vs-operational distinction is carried by event_type.
      amount: 0,
      currency: 'USD',
      eventData: {
        credits: params.credits,
        reason: params.reason,
        grantedBy: params.grantedBy ?? 'unknown',
      },
    },
  };
}
