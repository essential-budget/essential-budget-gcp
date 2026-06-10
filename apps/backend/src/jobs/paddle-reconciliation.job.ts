/**
 * Paddle Reconciliation Job
 *
 * Hourly background job that reconciles transactions from Paddle API.
 * Safety net for missed webhooks or client-initiated reconciliations.
 *
 * Flow:
 * 1. Read last_synced_at from app_settings
 * 2. Fetch all transactions from Paddle updated since last sync
 * 3. Process completed transactions through idempotent handler
 * 4. Update last_synced_at
 *
 * Note: Job execution logging is handled by the runJob wrapper in cron-jobs.ts.
 * This function focuses solely on the reconciliation logic.
 *
 * TESTABILITY: All external dependencies are injectable via the deps parameter.
 * Production code calls with no arguments to use defaults.
 * Tests can inject mocks for all dependencies.
 */

import { sql } from '../db/config';
import { getPaddleClient } from '../lib/services/paddle-client';
import {
  processTransactionCompleted,
  type PaddleTransaction,
  type ProcessTransactionResult,
} from '../services/transaction-processor';
import {
  createAppSettingsRepository,
  type AppSettingsRepository,
} from '../repositories/app-settings.repository';
import type { Paddle } from '@paddle/paddle-node-sdk';

// ============================================================================
// TYPES
// ============================================================================

export interface ReconciliationResult {
  processed: number;
  skipped: number;
  failed: number;
  errors: string[];
  /** True if max transactions limit was reached (may have more to process) */
  hasMore?: boolean;
}

/**
 * Maximum number of transactions to process per job run.
 * Prevents runaway processing on first run or after extended downtime.
 * If this limit is reached, the job will process remaining transactions on next run.
 */
const MAX_TRANSACTIONS_PER_RUN = 500;

/**
 * Dependencies that can be injected for testing
 */
export interface ReconciliationDependencies {
  /** Repository for app settings and reconciliation log */
  appSettingsRepo: AppSettingsRepository;

  /** Function to fetch transactions from Paddle API (returns hasMore flag) */
  fetchTransactionsSince: (
    since: Date,
    maxTransactions: number,
  ) => Promise<{
    transactions: PaddleTransaction[];
    hasMore: boolean;
  }>;

  /** Function to look up user by Firebase UID */
  getUserByFirebaseUid: (
    firebaseUid: string,
  ) => Promise<{ id: string; email: string } | null>;

  /** Function to process a transaction (idempotent) */
  processTransaction: (
    params: Parameters<typeof processTransactionCompleted>[0],
  ) => Promise<ProcessTransactionResult>;

  /** Generate a unique job ID */
  generateJobId: () => string;
}

// ============================================================================
// DEFAULT DEPENDENCIES (Production)
// ============================================================================

/**
 * Fetch transactions updated since the given timestamp from Paddle API.
 * Handles pagination automatically, up to maxTransactions limit.
 *
 * @param since - Fetch transactions updated since this timestamp
 * @param maxTransactions - Maximum number of transactions to fetch (prevents runaway on first run)
 * @returns Transactions and whether there are more to fetch
 */
async function defaultFetchTransactionsSince(
  since: Date,
  maxTransactions: number,
): Promise<{ transactions: PaddleTransaction[]; hasMore: boolean }> {
  const paddle: Paddle = getPaddleClient();
  const transactions: PaddleTransaction[] = [];

  const transactionCollection = paddle.transactions.list({
    updatedAt: `[GTE]${since.toISOString()}`,
    status: ['completed'],
    perPage: 200,
  });

  for await (const txn of transactionCollection) {
    transactions.push({
      id: txn.id,
      status: txn.status,
      customer_id: txn.customerId ?? undefined,
      subscription_id: txn.subscriptionId ?? undefined,
      currency_code: txn.currencyCode ?? undefined,
      custom_data: txn.customData as { firebase_uid?: string } | undefined,
      items: txn.items?.map((item) => ({
        price: item.price ? { id: item.price.id } : undefined,
      })),
      details: txn.details
        ? {
            totals: {
              total: txn.details.totals?.total ?? undefined,
            },
          }
        : undefined,
    });

    // Stop if we've reached the limit
    if (transactions.length >= maxTransactions) {
      return { transactions, hasMore: true };
    }
  }

  return { transactions, hasMore: false };
}

/**
 * Look up PostgreSQL user by Firebase UID
 */
async function defaultGetUserByFirebaseUid(
  firebaseUid: string,
): Promise<{ id: string; email: string } | null> {
  // row-security-ignore: Job - looking up user by firebase_uid, protected by CRON_AUTH_TOKEN
  const [user] = await sql`
    SELECT id, email FROM users WHERE firebase_uid = ${firebaseUid}
  `;
  return user ? { id: user.id, email: user.email } : null;
}

/**
 * Create default dependencies for production use
 */
export function createDefaultDependencies(): ReconciliationDependencies {
  return {
    appSettingsRepo: createAppSettingsRepository(),
    fetchTransactionsSince: (since, maxTransactions) =>
      defaultFetchTransactionsSince(since, maxTransactions),
    getUserByFirebaseUid: defaultGetUserByFirebaseUid,
    processTransaction: processTransactionCompleted,
    generateJobId: () => `recon-${Date.now()}`,
  };
}

// ============================================================================
// MAIN JOB FUNCTION
// ============================================================================

/**
 * Reconcile transactions from Paddle API.
 * Fetches all transactions updated since last sync and processes any missing ones.
 * Idempotent - safe to run multiple times.
 *
 * @param deps - Injectable dependencies (defaults to production implementations)
 */
export async function runPaddleReconciliation(
  deps: ReconciliationDependencies = createDefaultDependencies(),
): Promise<ReconciliationResult> {
  const jobId = deps.generateJobId();
  console.log(`[${jobId}] Starting Paddle reconciliation job`);

  const result: ReconciliationResult = {
    processed: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };

  try {
    // 1. Get last sync timestamp
    const lastSyncedAtStr = await deps.appSettingsRepo.get(
      'paddle_last_synced_at',
    );
    const syncFrom = lastSyncedAtStr
      ? new Date(lastSyncedAtStr)
      : new Date(Date.now() - 24 * 60 * 60 * 1000); // Default: 24h ago

    console.log(
      `[${jobId}] Fetching transactions updated since ${syncFrom.toISOString()}`,
    );

    // 2. Fetch transactions from Paddle (with limit to prevent runaway)
    const { transactions, hasMore } = await deps.fetchTransactionsSince(
      syncFrom,
      MAX_TRANSACTIONS_PER_RUN,
    );
    result.hasMore = hasMore;

    if (hasMore) {
      console.log(
        `[${jobId}] Found ${transactions.length}+ transactions (limit reached, more available)`,
      );
    } else {
      console.log(
        `[${jobId}] Found ${transactions.length} transactions to check`,
      );
    }

    // 3. Process each transaction
    for (const transaction of transactions) {
      try {
        // Skip non-completed transactions
        if (transaction.status !== 'completed') {
          result.skipped++;
          continue;
        }

        // Extract Firebase UID from custom data
        const customData = transaction.custom_data;
        if (!customData?.firebase_uid) {
          console.warn(
            `[${jobId}] Transaction ${transaction.id} missing firebase_uid in custom_data`,
          );
          result.skipped++;
          continue;
        }

        // Look up PostgreSQL user ID from Firebase UID
        const pgUser = await deps.getUserByFirebaseUid(customData.firebase_uid);
        if (!pgUser) {
          console.warn(
            `[${jobId}] User not found for Firebase UID: ${customData.firebase_uid}`,
          );
          result.skipped++;
          continue;
        }

        // Process transaction (idempotent - will skip if already processed)
        const txnResult = await deps.processTransaction({
          transaction,
          pgUserId: pgUser.id,
          firebaseUid: customData.firebase_uid,
          userEmail: pgUser.email,
          requestId: jobId,
        });

        if (txnResult.type === 'skipped') {
          result.skipped++;
        } else {
          result.processed++;
        }
      } catch (error) {
        result.failed++;
        const errorMsg = `${transaction.id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        result.errors.push(errorMsg);
        console.error(
          `[${jobId}] Failed to process transaction ${transaction.id}:`,
          error,
        );
      }
    }

    // 4. Update last synced timestamp
    await deps.appSettingsRepo.set(
      'paddle_last_synced_at',
      new Date().toISOString(),
    );

    console.log(`[${jobId}] Reconciliation complete:`, result);
    return result;
  } catch (error) {
    console.error(`[${jobId}] Reconciliation job failed:`, error);
    throw error;
  }
}
