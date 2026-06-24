/**
 * Async utilities for timeout and retry logic
 */

export interface RetryOptions {
  /** Maximum number of retry attempts (default: 3) */
  maxRetries?: number;
  /** Base delay in ms between retries, doubles each attempt (default: 1000) */
  retryDelayMs?: number;
  /** Maximum delay between retries in ms (default: 30000) */
  maxDelayMs?: number;
  /** Function to determine if error is retryable (default: all errors) */
  shouldRetry?: (error: Error, attempt: number) => boolean;
  /** Callback when a retry is about to happen */
  onRetry?: (error: Error, attempt: number, delayMs: number) => void;
}

export interface TimeoutOptions {
  /** Timeout in milliseconds (default: 30000) */
  timeoutMs?: number;
  /** Custom error message for timeout */
  timeoutMessage?: string;
}

/**
 * Error thrown when an operation times out
 */
export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * Wrap a promise with a timeout.
 *
 * Note: This does NOT cancel the underlying operation - it only stops waiting for it.
 * For fetch requests that need actual cancellation, use withFetchTimeout instead.
 *
 * @example
 * const result = await withTimeout(
 *   () => someAsyncOperation(),
 *   { timeoutMs: 5000 }
 * );
 */
export async function withTimeout<T>(
  fn: () => Promise<T>,
  options: TimeoutOptions = {},
): Promise<T> {
  const { timeoutMs = 30000, timeoutMessage } = options;

  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(
        new TimeoutError(
          timeoutMessage ?? `Operation timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);

    fn()
      .then((result) => {
        clearTimeout(timeoutId);
        resolve(result);
      })
      .catch((error) => {
        clearTimeout(timeoutId);
        reject(error);
      });
  });
}

/**
 * Wrap a fetch-based operation with a timeout that actually cancels the request.
 * Uses AbortController to properly cancel the fetch.
 *
 * @example
 * const result = await withFetchTimeout(
 *   (signal) => fetch('/api/data', { signal }),
 *   { timeoutMs: 5000 }
 * );
 */
export async function withFetchTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: TimeoutOptions = {},
): Promise<T> {
  const { timeoutMs = 30000, timeoutMessage } = options;
  const controller = new AbortController();

  // The timeout is enforced TWO ways and both matter:
  //   1. controller.abort() cancels an in-flight fetch and frees the socket.
  //   2. The raced rejection GUARANTEES we settle even when `fn` awaits
  //      something that never observes the signal. ApiClient awaits Firebase
  //      getIdToken() BEFORE the fetch; a stalled token refresh after a
  //      long-idle login is not a fetch, ignores the abort, and used to hang
  //      the request forever with no timeout - the "History loads
  //      indefinitely" bug (2026-06-20). Abort-only was that bug: aborting a
  //      signal nothing is listening to yet never rejects anything.
  // A non-timeout rejection from `fn` (e.g. external cancellation) still wins
  // the race and propagates as-is, because `timeout` only rejects on OUR timer.
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      // Reject FIRST, then abort. `fn` may reject synchronously from its own
      // abort handler; rejecting the timeout before calling abort() guarantees
      // the race settles as a TimeoutError rather than that AbortError.
      reject(
        new TimeoutError(
          timeoutMessage ?? `Request timed out after ${timeoutMs}ms`,
        ),
      );
      controller.abort();
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeout]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

/**
 * Sleep for a specified duration
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wrap a promise-returning function with retry logic
 *
 * @example
 * const result = await withRetry(
 *   () => fetch('/api/data'),
 *   { maxRetries: 3, retryDelayMs: 1000 }
 * );
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxRetries = 3,
    retryDelayMs = 1000,
    maxDelayMs = 30000,
    shouldRetry = () => true,
    onRetry,
  } = options;

  // maxRetries counts TOTAL attempts; clamp so fn() always runs at least
  // once. A value of 0 used to skip the loop entirely and fall through to
  // `throw lastError` with lastError still null - the caller got a
  // meaningless null rejection and the operation never executed.
  const totalAttempts = Math.max(1, maxRetries);

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if we should retry
      if (!shouldRetry(lastError, attempt)) {
        throw lastError;
      }

      // If we have retries left, wait before retrying
      if (attempt < totalAttempts - 1) {
        const delay = Math.min(retryDelayMs * Math.pow(2, attempt), maxDelayMs);
        onRetry?.(lastError, attempt, delay);
        await sleep(delay);
      }
    }
  }

  // All retries exhausted
  throw lastError;
}

/**
 * Wrap a promise-returning function with both timeout and retry logic.
 *
 * Note: This does NOT cancel the underlying operation on timeout.
 * For fetch requests, use withFetchTimeoutAndRetry instead.
 *
 * @example
 * const result = await withTimeoutAndRetry(
 *   () => someAsyncOperation(),
 *   { timeoutMs: 5000, maxRetries: 3 }
 * );
 */
export async function withTimeoutAndRetry<T>(
  fn: () => Promise<T>,
  options: TimeoutOptions & RetryOptions = {},
): Promise<T> {
  const { timeoutMs, timeoutMessage, ...retryOptions } = options;

  return withRetry(
    () => withTimeout(fn, { timeoutMs, timeoutMessage }),
    retryOptions,
  );
}

/**
 * Wrap a fetch-based operation with both timeout (with cancellation) and retry logic.
 * Uses AbortController to properly cancel requests on timeout.
 *
 * @example
 * const result = await withFetchTimeoutAndRetry(
 *   (signal) => fetch('/api/data', { signal }),
 *   { timeoutMs: 5000, maxRetries: 3 }
 * );
 */
export async function withFetchTimeoutAndRetry<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: TimeoutOptions & RetryOptions = {},
): Promise<T> {
  const { timeoutMs, timeoutMessage, ...retryOptions } = options;

  return withRetry(
    () => withFetchTimeout(fn, { timeoutMs, timeoutMessage }),
    retryOptions,
  );
}
