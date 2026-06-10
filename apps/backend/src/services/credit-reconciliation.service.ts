/**
 * Credit Reconciliation Service
 *
 * Handles client-initiated reconciliation of credit purchases.
 * Called when webhook hasn't arrived within expected timeframe.
 *
 * TESTABILITY: All external dependencies are injectable via the deps parameter.
 */

import { getPaddleClient } from '../lib/services/paddle-client';
import {
  createCreditPackRepository,
  type CreditPackRepository,
} from '../repositories/credit-pack.repository';
import {
  processTransactionCompleted,
  type PaddleTransaction,
} from './transaction-processor';
import type { Paddle } from '@paddle/paddle-node-sdk';

// ============================================================================
// TYPES
// ============================================================================

export interface ReconcileParams {
  transactionId: string;
  firebaseUid: string;
  pgUserId: string;
  userEmail: string;
  requestId: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface ReconcileResult {
  found: boolean;
  credits?: number;
  transactionId?: string;
  source?: 'cache' | 'paddle_api';
  type?: 'credits' | 'subscription';
  status?: string;
  reason?: string;
  message?: string;
  error?: string;
}

export interface ReconcileDependencies {
  creditPackRepo: CreditPackRepository;
  fetchTransaction: (
    transactionId: string,
  ) => Promise<PaddleTransaction | null>;
  processTransaction: typeof processTransactionCompleted;
}

// ============================================================================
// DEFAULT DEPENDENCIES
// ============================================================================

async function defaultFetchTransaction(
  transactionId: string,
): Promise<PaddleTransaction | null> {
  const paddle: Paddle = getPaddleClient();
  const transaction = await paddle.transactions.get(transactionId);

  return {
    id: transaction.id,
    status: transaction.status,
    customer_id: transaction.customerId ?? undefined,
    subscription_id: transaction.subscriptionId ?? undefined,
    currency_code: transaction.currencyCode ?? undefined,
    custom_data: transaction.customData as
      | { firebase_uid?: string }
      | undefined,
    items: transaction.items?.map((item) => ({
      price: item.price ? { id: item.price.id } : undefined,
    })),
    details: transaction.details
      ? {
          totals: {
            total: transaction.details.totals?.total ?? undefined,
          },
        }
      : undefined,
  };
}

export function createDefaultReconcileDependencies(): ReconcileDependencies {
  return {
    creditPackRepo: createCreditPackRepository(),
    fetchTransaction: defaultFetchTransaction,
    processTransaction: processTransactionCompleted,
  };
}

// ============================================================================
// SERVICE FUNCTIONS
// ============================================================================

/**
 * Check if a purchase has been processed (fast DB lookup)
 * Uses optimized single-query ownership check.
 */
export async function checkPurchaseStatus(
  transactionId: string,
  pgUserId: string,
  deps: Pick<ReconcileDependencies, 'creditPackRepo'> = {
    creditPackRepo: createCreditPackRepository(),
  },
): Promise<ReconcileResult> {
  // Single query: find pack AND verify ownership
  const pack = await deps.creditPackRepo.findByTransactionIdForUser(
    transactionId,
    pgUserId,
  );

  if (pack) {
    return {
      found: true,
      credits: pack.creditsPurchased,
      transactionId: pack.txnId,
    };
  }

  return { found: false };
}

/**
 * Reconcile a transaction from Paddle API
 * Fetches from Paddle if not in local DB, verifies ownership, processes payment
 */
export async function reconcileTransaction(
  params: ReconcileParams,
  deps: ReconcileDependencies = createDefaultReconcileDependencies(),
): Promise<ReconcileResult> {
  const {
    transactionId,
    firebaseUid,
    pgUserId,
    userEmail,
    requestId,
    ipAddress,
    userAgent,
  } = params;

  // Check if already processed with ownership verification (single optimized query)
  const existing = await deps.creditPackRepo.findByTransactionIdForUser(
    transactionId,
    pgUserId,
  );

  if (existing) {
    return {
      found: true,
      credits: existing.creditsPurchased,
      transactionId: existing.txnId,
      source: 'cache',
    };
  }

  // Check if transaction exists but belongs to different user (security check)
  const anyPack = await deps.creditPackRepo.findByTransactionId(transactionId);
  if (anyPack) {
    // Transaction exists but doesn't belong to this user
    return { found: false, error: 'Transaction not found' };
  }

  // Fetch from Paddle API
  console.log(
    `[${requestId}] Reconciling transaction ${transactionId} from Paddle API`,
  );

  const txnData = await deps.fetchTransaction(transactionId);

  if (!txnData) {
    return { found: false, error: 'Transaction not found in Paddle' };
  }

  // Verify this transaction belongs to this user
  const customData = txnData.custom_data;
  if (customData?.firebase_uid !== firebaseUid) {
    console.warn(
      `[${requestId}] Transaction ${transactionId} does not belong to user ${firebaseUid}`,
    );
    return { found: false, error: 'Transaction not found' };
  }

  // Only process completed transactions
  if (txnData.status !== 'completed') {
    return {
      found: false,
      status: txnData.status,
      message: 'Transaction not yet completed',
    };
  }

  // Process through existing idempotent handler
  const result = await deps.processTransaction({
    transaction: txnData,
    pgUserId,
    firebaseUid,
    userEmail,
    requestId,
    ipAddress,
    userAgent,
  });

  if (result.type === 'credits') {
    return {
      found: true,
      credits: result.credits,
      transactionId,
      source: 'paddle_api',
    };
  } else if (result.type === 'subscription') {
    return {
      found: true,
      type: 'subscription',
      transactionId,
      source: 'paddle_api',
    };
  } else {
    return {
      found: false,
      reason: result.reason,
      message: 'Transaction could not be processed',
    };
  }
}
