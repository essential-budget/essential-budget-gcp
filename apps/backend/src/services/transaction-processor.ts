/**
 * Transaction Processor Service
 *
 * Shared logic for processing completed Paddle transactions.
 * Used by:
 * - Webhook handler (primary path)
 * - Client-initiated reconciliation endpoint (backup)
 * - Hourly background job (safety net)
 *
 * IDEMPOTENT: Safe to call multiple times for the same transaction.
 */

import { createCreditsService } from './credits.service';
import { createAiCreditsService } from './ai-credits.service';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { AI_CREDITS_PACK_CREDITS } from '@my-eb-app/shared';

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

    await subscriptionRepo.upsert({
      user_id: pgUserId,
      customerId: transaction.customer_id,
      transactionId: transaction.id,
      status: 'active',
      tier: 'premium',
      source: 'paddle',
    });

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
