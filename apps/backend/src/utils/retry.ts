/**
 * Retry Utility
 *
 * Provides exponential backoff retry logic for API calls and other operations
 * that may fail temporarily due to rate limiting or transient errors.
 */

import { logger } from './logger';

export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffMultiplier?: number;
  shouldRetry?: (error: unknown) => boolean;
  onRetry?: (attempt: number, error: unknown, nextDelayMs: number) => void;
}

const DEFAULT_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2,
  shouldRetry: (error) => {
    // Default: retry on network errors and rate limiting
    const err = error as { code?: string; response?: { status?: number } };
    if (err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT') {
      return true;
    }
    if (err.response?.status === 429) {
      // Rate limited
      return true;
    }
    if (err.response?.status && err.response.status >= 500) {
      // Server errors
      return true;
    }
    return false;
  },
  onRetry: (attempt, error, nextDelayMs) => {
    const err = error as { message?: string };
    logger.info(`Retrying operation (attempt ${attempt})`, {
      error: err.message || String(error),
      nextDelayMs,
    });
  },
};

/**
 * Execute a function with exponential backoff retry logic
 *
 * @param fn - The async function to execute
 * @param options - Retry configuration options
 * @returns The result of the function if successful
 * @throws The last error if all retries fail
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  let lastError: unknown;
  let delayMs = opts.initialDelayMs;

  for (let attempt = 1; attempt <= opts.maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      // Check if we should retry
      if (!opts.shouldRetry(error)) {
        throw error;
      }

      // Check if we have more retries
      if (attempt === opts.maxRetries) {
        logger.error(
          `All retry attempts failed (${opts.maxRetries} attempts)`,
          {
            error: error instanceof Error ? error.message : String(error),
          },
        );
        throw error;
      }

      // Calculate next delay with exponential backoff
      const nextDelayMs = Math.min(delayMs, opts.maxDelayMs);

      // Call the retry callback if provided
      opts.onRetry(attempt, error, nextDelayMs);

      // Wait before retrying
      await sleep(nextDelayMs);

      // Increase delay for next retry
      delayMs = Math.min(delayMs * opts.backoffMultiplier, opts.maxDelayMs);
    }
  }

  throw lastError;
}

/**
 * Execute multiple async operations with retry logic in parallel
 *
 * @param operations - Array of async functions to execute
 * @param options - Retry configuration options
 * @returns Array of results (successful results and errors)
 */
export async function withRetryBatch<T>(
  operations: Array<() => Promise<T>>,
  options: RetryOptions = {},
): Promise<Array<{ success: boolean; result?: T; error?: unknown }>> {
  const results = await Promise.allSettled(
    operations.map((op) => withRetry(op, options)),
  );

  return results.map((result) => {
    if (result.status === 'fulfilled') {
      return { success: true, result: result.value };
    } else {
      return { success: false, error: result.reason };
    }
  });
}

/**
 * Sleep utility for delays
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Rate limiter for API calls
 * Ensures we don't exceed a certain number of calls per time window
 */
export class RateLimiter {
  private queue: Array<() => void> = [];
  private running = 0;

  constructor(
    private maxConcurrent: number,
    private minDelayMs: number = 100,
  ) {}

  /**
   * Execute a function with rate limiting
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Wait if we're at max concurrent
    while (this.running >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }

    this.running++;

    try {
      const result = await fn();

      // Add minimum delay between calls
      if (this.minDelayMs > 0) {
        await sleep(this.minDelayMs);
      }

      return result;
    } finally {
      this.running--;

      // Process next in queue
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
  }
}

/**
 * Specific retry configurations for different API services
 */
export const RETRY_CONFIGS = {
  reddit: {
    maxRetries: 5,
    initialDelayMs: 2000,
    shouldRetry: (error: unknown) => {
      // Reddit-specific error handling
      const err = error as { statusCode?: number; message?: string };
      if (err.statusCode === 429 || err.message?.includes('ratelimit')) {
        return true;
      }
      if (err.statusCode === 503) {
        // Service unavailable
        return true;
      }
      return DEFAULT_OPTIONS.shouldRetry(error);
    },
  },

  youtube: {
    maxRetries: 3,
    initialDelayMs: 1000,
    shouldRetry: (error: unknown) => {
      // YouTube API specific error handling
      const err = error as {
        code?: number;
        errors?: Array<{ reason?: string }>;
      };
      if (err.code === 403 && err.errors?.[0]?.reason === 'quotaExceeded') {
        logger.error('YouTube API quota exceeded - stopping retries');
        return false; // Don't retry quota errors
      }
      if (err.code === 429) {
        // Rate limited
        return true;
      }
      return DEFAULT_OPTIONS.shouldRetry(error);
    },
  },

  appStore: {
    maxRetries: 3,
    initialDelayMs: 3000,
    backoffMultiplier: 3, // More aggressive backoff for app stores
  },

  ai: {
    maxRetries: 2,
    initialDelayMs: 5000,
    shouldRetry: (error: unknown) => {
      // Don't retry on invalid prompts or content filtering
      const err = error as { message?: string };
      if (
        err.message?.includes('invalid') ||
        err.message?.includes('filtered')
      ) {
        return false;
      }
      return DEFAULT_OPTIONS.shouldRetry(error);
    },
  },
};
