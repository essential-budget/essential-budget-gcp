/**
 * Retry utility with exponential backoff
 *
 * Unlike withRetry in asyncUtils.ts (which only retries on thrown errors),
 * this utility can also retry based on the result value - useful for functions
 * that return a failure indicator (like `false`) instead of throwing.
 */

export interface RetryWithBackoffOptions<T> {
  /** Maximum number of retries (default: 3) */
  maxRetries?: number;
  /** Base delay in ms, doubles each attempt (default: 1000) */
  baseDelayMs?: number;
  /** Maximum delay between retries in ms (default: 30000) */
  maxDelayMs?: number;
  /** Return true to retry based on result (for non-throwing failures like returning false) */
  shouldRetry?: (result: T) => boolean;
  /**
   * Return false to give up immediately on a thrown error instead of retrying
   * it. Defaults to retrying every error, which is what every caller before
   * this option expected. Use it when only some failures are transient: a
   * dynamic import, for example, should retry a failed chunk fetch but
   * surface a module's own evaluation error at once.
   */
  shouldRetryError?: (error: unknown) => boolean;
}

/**
 * Execute a function with exponential backoff retry logic.
 *
 * Supports two retry patterns:
 * 1. Functions that throw on failure - will retry on any thrown error
 * 2. Functions that return a failure indicator - use shouldRetry to specify when to retry
 *
 * @example
 * // Pattern 1: Retry on thrown errors
 * const events = await retryWithBackoff(
 *   () => redisService.getPendingEvents(userId),
 *   { maxRetries: 3 }
 * );
 *
 * @example
 * // Pattern 2: Retry when result indicates failure
 * const connected = await retryWithBackoff(
 *   () => dataSyncSSE.waitForConnection(5000),
 *   { maxRetries: 3, shouldRetry: (result) => !result }
 * );
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryWithBackoffOptions<T> = {},
): Promise<T> {
  const {
    maxRetries = 3,
    baseDelayMs = 1000,
    maxDelayMs = 30000,
    shouldRetry = () => false,
    shouldRetryError = () => true,
  } = options;

  let lastError: Error | null = null;
  let lastResult: T;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      lastResult = await fn();
      if (!shouldRetry(lastResult)) {
        return lastResult;
      }
    } catch (error) {
      lastError = error as Error;
      if (!shouldRetryError(error)) throw lastError;
    }

    if (attempt < maxRetries) {
      const delay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  if (lastError) throw lastError;
  return lastResult!;
}
