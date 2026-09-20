/**
 * Transaction Processor Service
 *
 * Shared logic for processing completed Paddle transactions.
 * Used by:
 * - Webhook handler (primary path)
 * - Client-initiated reconciliation endpoint (backup)
 * - Hourly background job (safety net)
 *
 * IDEMPOTENT: Safe to call multiple times for the same transaction. Credit
 * purchases dedupe on the transaction id in their own ledger; a subscription
 * payment carries `billed_at` into the write, so a REPLAY can never restore an
 * entitlement that was deliberately revoked after the money was taken (D-068)
 * nor re-point the row at a subscription the customer has since replaced.
 */

import { createCreditsService } from './credits.service';
import { createAiCreditsService } from './ai-credits.service';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { AI_CREDITS_PACK_CREDITS } from '@my-eb-app/shared';
import { recordCompletedSubscriptionPayment } from './subscription-payment-ledger';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Paddle transaction data structure
 * Matches both webhook event.data and API transaction response
 */
export interface PaddleTransaction {
  id: string;
  status: string;
  customer_id?: string;
  subscription_id?: string;
  currency_code?: string;
  /**
   * When Paddle billed this transaction (`billed_at`, with `created_at` as the
   * fallback). This is the age of the money, and the subscription branch below
   * needs it: the hourly job REPLAYS transactions, so "a completed payment
   * exists" is not the same fact as "this payment is current evidence".
   */
  billed_at?: string | null;
  created_at?: string | null;
  custom_data?: {
    firebase_uid?: string;
  };
  items?: Array<{
    price?: {
      id?: string;
    };
  }>;
  details?: {
    totals?: {
      subtotal?: string;
      tax?: string;
      discount?: string;
      total?: string;
    };
  };
}

export interface ProcessTransactionParams {
  transaction: PaddleTransaction;
  pgUserId: string;
  firebaseUid: string; // Required for SSE routing
  userEmail: string;
  requestId: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ProcessTransactionResult {
  type: 'credits' | 'ai_credits' | 'subscription' | 'skipped';
  credits?: number;
  reason?: string;
}

// ============================================================================
// PRICE ID MAPPING
// ============================================================================

/**
 * Maps Paddle price IDs to credit amounts.
 * Uses lazy lookup to support environment variable changes during testing.
 */
function getCreditsForPriceId(priceId: string): number | null {
  // Build mapping at call time to support env var changes in tests
  const priceIdToCredits: Record<string, number> = {};

  const pri100 = process.env.PADDLE_CREDITS_100_PRICE_ID;
  const pri250 = process.env.PADDLE_CREDITS_250_PRICE_ID;
  const pri500 = process.env.PADDLE_CREDITS_500_PRICE_ID;
  const pri1000 = process.env.PADDLE_CREDITS_1000_PRICE_ID;

  if (pri100) priceIdToCredits[pri100] = 100;
  if (pri250) priceIdToCredits[pri250] = 250;
  if (pri500) priceIdToCredits[pri500] = 500;
  if (pri1000) priceIdToCredits[pri1000] = 1000;

  return priceIdToCredits[priceId] ?? null;
}

/**
 * Is this price the "500 AI Credits" pack (v2 pricing D8)?
 * Lazy env lookup for the same testability reason as getCreditsForPriceId.
 */
function isAiCreditsPriceId(priceId: string): boolean {
  const aiPackPriceId = process.env.PADDLE_AI_CREDITS_PRICE_ID;
  return Boolean(aiPackPriceId) && priceId === aiPackPriceId;
}

/**
 * When Paddle billed this transaction, or null when the payload says nothing.
 * `billed_at` is what a completed transaction carries; `created_at` covers a
 * payload that omits it. An unparseable value is treated as unknown rather
 * than as an Invalid Date, which no comparison would ever be true for.
 */
export function getTransactionPaidAt(
  transaction: PaddleTransaction,
): Date | null {
  const raw = transaction.billed_at || transaction.created_at;
  if (!raw) return null;
  const paidAt = new Date(raw);
  return Number.isNaN(paidAt.getTime()) ? null : paidAt;
}

// ============================================================================
// TRANSACTION PROCESSOR
// ============================================================================

/**
 * Process a completed Paddle transaction.
 * Idempotent - safe to call multiple times for the same transaction.
 * Used by both webhook handler and reconciliation endpoints.
 *
 * @param params - Transaction data and user context
 * @returns Processing result with type and details
 */
export async function processTransactionCompleted(
  params: ProcessTransactionParams,
): Promise<ProcessTransactionResult> {
  const {
    transaction,
    pgUserId,
    firebaseUid,
    userEmail,
    requestId,
    ipAddress,
    userAgent,
  } = params;

  // ================================================================
  // DISTINGUISH: Subscription payment vs One-time credit purchase
  // ================================================================
  if (transaction.subscription_id) {
    // ==========================================
    // SUBSCRIPTION PAYMENT
    // ==========================================
    const subscriptionRepo = createSubscriptionRepository();

    await recordCompletedSubscriptionPayment({
      pgUserId,
      userEmail,
      transaction,
      ipAddress,
      userAgent,
    });

    const recorded = await subscriptionRepo.upsert(
      {
        user_id: pgUserId,
        customerId: transaction.customer_id,
        // The paid-for subscription's id must be stored here, not only by the
        // `subscription.created`/`subscription.updated` webhooks. Those are
        // exactly the webhooks that get lost, and
        // `subscriptions.subscription_id` is the identity the hourly sweep
        // re-reads from Paddle: a stale id there means the sweep would ask
        // Paddle about a subscription the user has already replaced. Paddle
        // Billing mints a NEW id on resubscribe (a canceled subscription
        // cannot be reactivated), so without this line a resubscriber whose
        // `subscription.created` was lost would be canceled by the sweep while
        // paying.
        subscriptionId: transaction.subscription_id,
        transactionId: transaction.id,
        status: 'active',
        tier: 'premium',
        source: 'paddle',
      },
      // This function is called for LIVE webhooks and for REPLAYS (the hourly
      // job re-lists every transaction Paddle has touched since the watermark,
      // and creating a chargeback adjustment touches the transaction it
      // adjusts; the authenticated reconcile endpoint replays on demand). So
      // the write states the AGE of its money and the repository refuses it
      // where it would overwrite something newer: it cannot un-cancel a
      // subscription with money that predates the ending (D-068), and it
      // cannot re-point the row at a subscription the customer has replaced,
      // which would hand the hourly sweep a dead id to cancel a paying
      // customer over. Money billed AFTER the ending still grants: Paddle
      // keeps billing a subscription it charged back, and that customer has
      // paid again.
      {
        payment: {
          subscriptionId: transaction.subscription_id,
          paidAt: getTransactionPaidAt(transaction),
        },
      },
    );

    if (!recorded) {
      console.log(
        `[${requestId}] Subscription payment not applied: this money is older than the subscription state it would overwrite (already ended, or the subscription has since been replaced)`,
        {
          userId: pgUserId,
          transactionId: transaction.id,
          subscriptionId: transaction.subscription_id,
          paidAt: getTransactionPaidAt(transaction),
        },
      );
      return { type: 'skipped', reason: 'stale_subscription_payment' };
    }

    console.log(`[${requestId}] Processed subscription payment:`, {
      userId: pgUserId,
      transactionId: transaction.id,
      customerId: transaction.customer_id,
    });

    return { type: 'subscription' };
  }

  // ==========================================
  // ONE-TIME PURCHASE (Credit Pack)
  // ==========================================
  const priceId = transaction.items?.[0]?.price?.id;

  if (!priceId) {
    console.warn(
      `[${requestId}] Transaction ${transaction.id} has no price ID`,
    );
    return { type: 'skipped', reason: 'no_price_id' };
  }

  // "500 AI Credits" pack (v2 pricing D8): a persistent rollover balance on
  // the unified AI allowance, distinct from icon-generation credits.
  if (isAiCreditsPriceId(priceId)) {
    const aiCreditsService = createAiCreditsService();

    await aiCreditsService.processPurchase({
      pgUserId,
      firebaseUid,
      userEmail,
      priceId,
      transactionId: transaction.id,
      credits: AI_CREDITS_PACK_CREDITS,
      amount: parseFloat(transaction.details?.totals?.total || '0') / 100, // Paddle sends cents
      currency: transaction.currency_code || 'USD',
      ipAddress,
      userAgent,
    });

    console.log(`[${requestId}] Processed AI-credit purchase:`, {
      userId: pgUserId,
      transactionId: transaction.id,
      credits: AI_CREDITS_PACK_CREDITS,
    });

    return { type: 'ai_credits', credits: AI_CREDITS_PACK_CREDITS };
  }

  const credits = getCreditsForPriceId(priceId);

  if (credits === null) {
    // Not a known credit price - might be another product type
    console.log(
      `[${requestId}] Unknown price ID (not a credit pack):`,
      priceId,
    );
    return { type: 'skipped', reason: 'unknown_price_id' };
  }

  // Process the credit purchase (idempotent - checks transaction ID internally)
  const creditsService = createCreditsService();

  await creditsService.processPurchase({
    pgUserId,
    firebaseUid,
    userEmail,
    priceId,
    transactionId: transaction.id,
    credits,
    amount: parseFloat(transaction.details?.totals?.total || '0') / 100, // Paddle sends cents
    currency: transaction.currency_code || 'USD',
    ipAddress,
    userAgent,
  });

  console.log(`[${requestId}] Processed credit purchase:`, {
    userId: pgUserId,
    transactionId: transaction.id,
    credits,
  });

  return { type: 'credits', credits };
}
