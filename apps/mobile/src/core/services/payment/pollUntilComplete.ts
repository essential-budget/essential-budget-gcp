/**
 * Generic Polling Utility for Payment Confirmation
 *
 * Provides a reusable, testable polling mechanism for waiting on async operations
 * like purchase confirmation or subscription activation.
 *
 * Features:
 * - Configurable timeouts and intervals
 * - Exponential backoff on consecutive errors
 * - Fallback reconciliation when polling times out
 * - Comprehensive error handling and logging
 * - Fully typed for type-safe usage
 */

// ============================================================================
// TYPES
// ============================================================================

/**
 * Result from a check function indicating whether the operation is complete
 */
export interface PollCheckResult<T> {
  /** Whether the operation has completed successfully */
  done: boolean;
  /** The result data if done is true */
  result?: T;
  /** Optional error message if the check itself failed */
  error?: string;
}

/**
 * Configuration for the polling operation
 */
export interface PollConfig<T> {
  /**
   * Function that checks current status.
   * Should return { done: true, result: T } when complete.
   * Should return { done: false } when still pending.
   * May throw on network/server errors (will be caught and retried).
   */
  checkFn: () => Promise<PollCheckResult<T>>;

  /**
   * Fallback function called if polling times out.
   * Typically fetches directly from payment provider API.
   * Should return the same shape as checkFn.
   */
  reconcileFn: () => Promise<PollCheckResult<T>>;

  /**
   * Maximum time to poll before falling back to reconciliation (ms).
   * @default 30000 (30 seconds)
   */
  maxWaitMs?: number;

  /**
   * Initial interval between poll attempts (ms).
   * @default 2000 (2 seconds)
   */
  pollIntervalMs?: number;

  /**
   * Maximum interval between poll attempts when backing off (ms).
   * @default 5000 (5 seconds)
   */
  maxPollIntervalMs?: number;

  /**
   * Label for logging (e.g., "purchase txn_abc123" or "subscription activation").
   */
  label: string;

  /**
   * Optional callback fired on each poll attempt (for testing/debugging).
   */
  onPollAttempt?: (attemptNumber: number, elapsedMs: number) => void;

  /**
   * Optional callback fired when an error occurs during polling.
   */
  onPollError?: (error: unknown, attemptNumber: number) => void;
}

/**
 * Final result from the polling operation
 */
export interface PollResult<T> {
  /** Whether the operation completed successfully */
  success: boolean;
  /** The result data if successful */
  data?: T;
  /** Where the result came from */
  source: 'poll' | 'reconcile' | 'error';
  /** Error message if not successful */
  error?: string;
  /** Number of poll attempts made */
  attempts: number;
  /** Total time spent polling (ms) */
  elapsedMs: number;
}

// ============================================================================
// UTILITIES
// ============================================================================

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Calculate backoff interval with exponential increase on consecutive errors.
 * Caps at maxInterval to prevent excessively long waits.
 */
function calculateBackoff(
  baseInterval: number,
  consecutiveErrors: number,
  maxInterval: number,
): number {
  if (consecutiveErrors === 0) {
    return baseInterval;
  }
  // Exponential backoff: base * 1.5^errors, capped at max
  const backoff = Math.min(
    baseInterval * Math.pow(1.5, consecutiveErrors),
    maxInterval,
  );
  return Math.round(backoff);
}

// ============================================================================
// MAIN FUNCTION
// ============================================================================

/**
 * Poll until an operation completes or timeout is reached.
 *
 * This function provides robust, testable polling with:
 * - Configurable timeouts and intervals
 * - Exponential backoff on consecutive errors
 * - Fallback to reconciliation on timeout
 * - Comprehensive logging and error handling
 *
 * @example
 * ```typescript
 * const result = await pollUntilComplete({
 *   label: 'purchase txn_abc123',
 *   checkFn: async () => {
 *     const status = await fetchPurchaseStatus(txnId);
 *     return { done: status.found, result: status };
 *   },
 *   reconcileFn: async () => {
 *     const result = await reconcileFromPaddle(txnId);
 *     return { done: result.found, result };
 *   },
 * });
 *
 * if (result.success) {
 *   console.log('Purchase confirmed:', result.data);
 * } else {
 *   console.error('Purchase failed:', result.error);
 * }
 * ```
 */
export async function pollUntilComplete<T>(
  config: PollConfig<T>,
): Promise<PollResult<T>> {
  const {
    checkFn,
    reconcileFn,
    maxWaitMs = 30000,
    pollIntervalMs = 2000,
    maxPollIntervalMs = 5000,
    label,
    onPollAttempt,
    onPollError,
  } = config;

  const startTime = Date.now();
  let attempts = 0;
  let consecutiveErrors = 0;

  console.log(`[Payment] Starting poll for ${label} (max ${maxWaitMs}ms)`);

  // Poll until timeout
  while (Date.now() - startTime < maxWaitMs) {
    attempts++;
    const elapsedMs = Date.now() - startTime;

    onPollAttempt?.(attempts, elapsedMs);

    try {
      const checkResult = await checkFn();

      // Reset consecutive errors on successful check
      consecutiveErrors = 0;

      if (checkResult.done && checkResult.result !== undefined) {
        console.log(
          `[Payment] ${label} completed via poll after ${elapsedMs}ms (${attempts} attempts)`,
        );
        return {
          success: true,
          data: checkResult.result,
          source: 'poll',
          attempts,
          elapsedMs,
        };
      }

      // Check returned an error but didn't throw
      if (checkResult.error) {
        console.warn(
          `[Payment] ${label} check returned error: ${checkResult.error}`,
        );
      }
    } catch (error) {
      consecutiveErrors++;
      onPollError?.(error, attempts);

      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      console.warn(
        `[Payment] ${label} poll attempt ${attempts} failed (${consecutiveErrors} consecutive): ${errorMessage}`,
      );

      // Don't immediately fail - continue polling despite errors
      // The reconcile function will be our fallback
    }

    // Calculate next interval with backoff if we've had consecutive errors
    const nextInterval = calculateBackoff(
      pollIntervalMs,
      consecutiveErrors,
      maxPollIntervalMs,
    );

    // Check if waiting would exceed timeout
    if (Date.now() - startTime + nextInterval >= maxWaitMs) {
      break;
    }

    await sleep(nextInterval);
  }

  // Polling timed out - attempt reconciliation
  const elapsedBeforeReconcile = Date.now() - startTime;
  console.log(
    `[Payment] ${label} polling timed out after ${elapsedBeforeReconcile}ms (${attempts} attempts), attempting reconciliation`,
  );

  try {
    const reconcileResult = await reconcileFn();
    const totalElapsed = Date.now() - startTime;

    if (reconcileResult.done && reconcileResult.result !== undefined) {
      console.log(
        `[Payment] ${label} completed via reconciliation after ${totalElapsed}ms`,
      );
      return {
        success: true,
        data: reconcileResult.result,
        source: 'reconcile',
        attempts,
        elapsedMs: totalElapsed,
      };
    }

    // Reconciliation didn't find it either
    const errorMsg = reconcileResult.error || 'Not found after reconciliation';
    console.warn(`[Payment] ${label} reconciliation failed: ${errorMsg}`);

    return {
      success: false,
      source: 'reconcile',
      error: errorMsg,
      attempts,
      elapsedMs: totalElapsed,
    };
  } catch (error) {
    const totalElapsed = Date.now() - startTime;
    const errorMessage =
      error instanceof Error ? error.message : 'Reconciliation failed';

    console.error(
      `[Payment] ${label} reconciliation threw error: ${errorMessage}`,
    );

    return {
      success: false,
      source: 'error',
      error: errorMessage,
      attempts,
      elapsedMs: totalElapsed,
    };
  }
}
