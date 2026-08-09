/**
 * Paddle Reconciliation Job
 *
 * Hourly background job that repairs anything the Paddle webhooks missed.
 * It has TWO legs, because a webhook can be lost in either direction:
 *
 *   1. TRANSACTIONS - replay every transaction Paddle updated since the last
 *      watermark through the idempotent purchase handler, so a missed
 *      `transaction.completed` still grants what was paid for.
 *   2. SUBSCRIPTIONS (D-059) - re-read a rotating page of locally-active
 *      Paddle subscriptions and converge local state onto what Paddle
 *      reports, so a missed `subscription.canceled` cannot leave a user on
 *      free premium with per-item Plaid billing running indefinitely.
 *
 * Flow:
 * 1. Read last_synced_at from app_settings
 * 2. Fetch all transactions from Paddle updated since last sync
 * 3. Process completed transactions through idempotent handler
 * 4. Update last_synced_at
 * 5. Re-verify one page of subscriptions, advancing a rotating cursor
 *
 * Note: Job execution logging is handled by the runJob wrapper in cron-jobs.ts.
 * This function focuses solely on the reconciliation logic.
 *
 * TESTABILITY: All external dependencies are injectable via the deps parameter.
 * Production code calls with no arguments to use defaults.
 * Tests can inject mocks for all dependencies.
 */

import { sql } from '../db/config';
import {
  buildTransactionsUpdatedSinceQuery,
  getPaddleClient,
  PADDLE_TRANSACTION_PAGE_SIZE,
} from '../lib/services/paddle-client';
import {
  processTransactionCompleted,
  type PaddleTransaction,
  type ProcessTransactionResult,
} from '../services/transaction-processor';
import {
  createAppSettingsRepository,
  type AppSettingsRepository,
} from '../repositories/app-settings.repository';
import {
  createSubscriptionRepository,
  SUBSCRIPTION_CURSOR_START,
  type PaddleSubscriptionRow,
} from '../repositories/subscription.repository';
import { reconcileSubscriptionWithPaddle } from '../services/subscription-lifecycle.service';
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
  /** Subscriptions re-read from Paddle this run (D-059). */
  subscriptionsChecked: number;
  /** Subscriptions whose local state was corrected to match Paddle. */
  subscriptionsConverged: number;
  /** Subscriptions whose re-verification threw. */
  subscriptionsFailed: number;
}

/**
 * Maximum number of transactions to process per job run.
 * Prevents runaway processing on first run or after extended downtime.
 * If this limit is reached, the job will process remaining transactions on next run.
 */
const MAX_TRANSACTIONS_PER_RUN = 500;

/**
 * Subscriptions re-read from Paddle per run. The sweep is a rotation, not a
 * full scan: each hourly run takes the next page by primary key and wraps at
 * the end, so the Paddle API call budget is bounded no matter how many
 * subscribers exist and every row is re-verified within a predictable number
 * of runs.
 */
export const MAX_SUBSCRIPTIONS_PER_RUN = 100;

/** app_settings key holding the sweep's rotation cursor. */
export const SUBSCRIPTION_CURSOR_SETTING = 'paddle_subscription_recheck_cursor';

/**
 * Log prefix for a reconciliation run that failed. This job is the recovery
 * path for missed billing webhooks: when IT is broken, nothing else notices.
 * D-060 shipped a broken query that failed on every hourly run in production
 * for months with no alert, so failures now emit one greppable line that a
 * log-based alert policy can match.
 */
export const RECONCILIATION_ALERT_PREFIX = '[ALERT] paddle-reconciliation';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  /** One rotating page of Paddle-backed subscriptions to re-verify (D-059) */
  listSubscriptionsForRecheck: (params: {
    afterId: string;
    limit: number;
  }) => Promise<PaddleSubscriptionRow[]>;

  /** Re-read one subscription from Paddle and converge local state onto it */
  reconcileSubscription: typeof reconcileSubscriptionWithPaddle;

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
export async function defaultFetchTransactionsSince(
  since: Date,
  maxTransactions: number,
  getClient: () => Paddle = getPaddleClient,
): Promise<{ transactions: PaddleTransaction[]; hasMore: boolean }> {
  const paddle: Paddle = getClient();
  const transactions: PaddleTransaction[] = [];

  // The comparison operator lives in the query KEY, never the value (D-060).
  // buildTransactionsUpdatedSinceQuery owns that encoding and is pinned
  // against the real SDK's wire output.
  const transactionCollection = paddle.transactions.list(
    buildTransactionsUpdatedSinceQuery(since, PADDLE_TRANSACTION_PAGE_SIZE),
  );

  for await (const txn of transactionCollection) {
    transactions.push({
      id: txn.id,
      status: txn.status,
      customer_id: txn.customerId ?? undefined,
      subscription_id: txn.subscriptionId ?? undefined,
      currency_code: txn.currencyCode ?? undefined,
      // The age of the money. This leg is a REPLAY, so the handler needs to
      // know whether a payment predates a cancellation it must not undo.
      billed_at: txn.billedAt ?? undefined,
      created_at: txn.createdAt ?? undefined,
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
 * One rotating page of Paddle-backed subscriptions to re-verify (D-059).
 * The repository factory is injectable for the same reason the Paddle client
 * is above: the seam is what lets the default wiring be tested without a
 * database or a network.
 */
export function defaultListSubscriptionsForRecheck(
  params: { afterId: string; limit: number },
  createRepo: typeof createSubscriptionRepository = createSubscriptionRepository,
): Promise<PaddleSubscriptionRow[]> {
  return createRepo().listSubscriptionsForRecheck(params);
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
    listSubscriptionsForRecheck: defaultListSubscriptionsForRecheck,
    reconcileSubscription: reconcileSubscriptionWithPaddle,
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
    subscriptionsChecked: 0,
    subscriptionsConverged: 0,
    subscriptionsFailed: 0,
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

    // 5. Re-verify a rotating page of subscriptions (D-059)
    await reconcileSubscriptionPage(deps, jobId, result);

    console.log(`[${jobId}] Reconciliation complete:`, result);

    // A run that finished but could not process everything is still a
    // recovery-path failure: surface it the same way a fatal run is surfaced.
    if (result.failed > 0 || result.subscriptionsFailed > 0) {
      console.error(`${RECONCILIATION_ALERT_PREFIX} completed with failures`, {
        jobId,
        transactionsFailed: result.failed,
        subscriptionsFailed: result.subscriptionsFailed,
        errors: result.errors,
      });
    }

    return result;
  } catch (error) {
    console.error(
      `${RECONCILIATION_ALERT_PREFIX} run failed`,
      {
        jobId,
        message: error instanceof Error ? error.message : String(error),
      },
      error,
    );
    throw error;
  }
}

/**
 * Re-verify one page of locally-active Paddle subscriptions against the
 * Paddle API and converge local state onto it (D-059).
 *
 * The page is a ROTATION over `subscriptions.id`: the cursor persists in
 * app_settings between hourly runs and resets to the start once a short page
 * proves the end was reached. That bounds the Paddle API calls per run while
 * still re-verifying every row on a predictable cycle.
 *
 * Never fatal. A Paddle outage or a single bad row must not lose the
 * transaction leg's work, which has already been committed and watermarked;
 * failures are counted, alerted on by the caller, and retried next hour.
 */
async function reconcileSubscriptionPage(
  deps: ReconciliationDependencies,
  jobId: string,
  result: ReconciliationResult,
): Promise<void> {
  let rows: PaddleSubscriptionRow[];
  const storedCursor = await deps.appSettingsRepo.get(
    SUBSCRIPTION_CURSOR_SETTING,
  );
  // A malformed stored cursor would make the `::uuid` bind throw and take the
  // whole sweep down every hour. Restart the rotation instead.
  const cursor =
    storedCursor && UUID_PATTERN.test(storedCursor)
      ? storedCursor
      : SUBSCRIPTION_CURSOR_START;

  try {
    rows = await deps.listSubscriptionsForRecheck({
      afterId: cursor,
      limit: MAX_SUBSCRIPTIONS_PER_RUN,
    });
  } catch (error) {
    result.subscriptionsFailed++;
    const message = error instanceof Error ? error.message : 'Unknown error';
    result.errors.push(`subscription-page: ${message}`);
    console.error(
      `[${jobId}] Failed to list subscriptions to re-verify:`,
      error,
    );
    return;
  }

  for (const row of rows) {
    result.subscriptionsChecked++;
    try {
      const action = await deps.reconcileSubscription({
        paddleSubscriptionId: row.paddleSubscriptionId as string,
        localStatus: row.status,
        // The stored pending cancellation, so the sweep can see when Paddle's
        // scheduled_change no longer agrees with it (D-061). Its only live
        // writer is the `subscription.updated` webhook, so this is the leg
        // that repairs a lost one - in BOTH directions, because the flag
        // grants no entitlement either way.
        localCancelAtPeriodEnd: row.cancelAtPeriodEnd,
        // A sweep never grants an entitlement: see
        // decideSubscriptionConvergence for why the upgrade direction belongs
        // to the money-backed transaction leg.
        allowActivation: false,
        pgUserId: row.pgUserId,
        firebaseUid: row.firebaseUid,
        userEmail: row.email,
        requestId: jobId,
      });

      if (action !== 'none') {
        result.subscriptionsConverged++;
        console.warn(
          `[${jobId}] Repaired subscription state Paddle never told us about:`,
          { userId: row.pgUserId, localStatus: row.status, action },
        );
      }
    } catch (error) {
      result.subscriptionsFailed++;
      const message = error instanceof Error ? error.message : 'Unknown error';
      result.errors.push(`${row.paddleSubscriptionId}: ${message}`);
      console.error(
        `[${jobId}] Failed to re-verify subscription ${row.paddleSubscriptionId}:`,
        error,
      );
    }
  }

  // A short page means the rotation reached the end: start over next run.
  const nextCursor =
    rows.length < MAX_SUBSCRIPTIONS_PER_RUN
      ? SUBSCRIPTION_CURSOR_START
      : rows[rows.length - 1].rowId;
  await deps.appSettingsRepo.set(SUBSCRIPTION_CURSOR_SETTING, nextCursor);
}
