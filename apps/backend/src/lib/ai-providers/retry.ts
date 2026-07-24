/**
 * Retry Utility for AI API Calls
 *
 * Provides a single-retry mechanism for transient errors while
 * immediately failing on permanent errors (auth, permissions, moderation).
 */

/**
 * Error categories for retry decision
 */
export type ErrorCategory =
  | 'transient' // Retry: rate limits, timeouts, temporary failures
  | 'permanent'; // No retry: auth, permissions, invalid input, moderation

/**
 * Result of error classification
 */
interface ClassifiedError {
  category: ErrorCategory;
  message: string;
  originalError: unknown;
}

/**
 * Patterns that indicate transient errors (should retry)
 */
const TRANSIENT_ERROR_PATTERNS = [
  // Rate limiting
  'RESOURCE_EXHAUSTED',
  'RATE_LIMIT',
  'rate limit',
  'out of capacity',
  'Too Many Requests',
  '429',
  // Timeouts
  'DEADLINE_EXCEEDED',
  'timeout',
  'timed out',
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  // Temporary server errors
  'UNAVAILABLE',
  'temporarily unavailable',
  'Service Unavailable',
  '503',
  '502',
  '504',
  // Network errors
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'network error',
  'fetch failed',
  // Generic transient
  'INTERNAL',
  '500',
  'internal error',
  'try again',
];

/**
 * Patterns that indicate permanent errors (should NOT retry)
 */
const PERMANENT_ERROR_PATTERNS = [
  // Authentication/Authorization
  'PERMISSION_DENIED',
  'UNAUTHENTICATED',
  'API_KEY_INVALID',
  'Invalid API key',
  'authentication',
  'unauthorized',
  '401',
  '403',
  // Invalid input
  'INVALID_ARGUMENT',
  'INVALID_REQUEST',
  'Bad Request',
  '400',
  // Content moderation
  'MODERATION_REJECTED',
  'Content filtered',
  'content may have been filtered',
  'blocked for safety',
  'SAFETY',
  'violates safety guidelines',
  // Quota (different from rate limit - requires manual action)
  'QUOTA_EXCEEDED',
  'quota exceeded',
  // Not found
  'NOT_FOUND',
  '404',
  // Client is not configured
  'not configured',
  'not available',
  'not initialized',
];

/**
 * Classify an error to determine if it should be retried
 *
 * @param error - The error to classify
 * @returns Classified error with category and message
 */
export function classifyError(error: unknown): ClassifiedError {
  // Extract error message from various error types
  let message: string;

  if (error instanceof Error) {
    message = error.message;
  } else if (typeof error === 'string') {
    message = error;
  } else if (error && typeof error === 'object') {
    // Handle API error objects with nested messages
    const errorObj = error as Record<string, unknown>;
    if (typeof errorObj.message === 'string') {
      message = errorObj.message;
    } else if (errorObj.error && typeof errorObj.error === 'object') {
      const nestedError = errorObj.error as Record<string, unknown>;
      message =
        typeof nestedError.message === 'string'
          ? nestedError.message
          : JSON.stringify(error);
    } else {
      message = JSON.stringify(error);
    }
  } else {
    message = 'Unknown error';
  }

  // Check for permanent errors first (higher priority)
  for (const pattern of PERMANENT_ERROR_PATTERNS) {
    if (message.toLowerCase().includes(pattern.toLowerCase())) {
      return {
        category: 'permanent',
        message,
        originalError: error,
      };
    }
  }

  // Check for transient errors
  for (const pattern of TRANSIENT_ERROR_PATTERNS) {
    if (message.toLowerCase().includes(pattern.toLowerCase())) {
      return {
        category: 'transient',
        message,
        originalError: error,
      };
    }
  }

  // Default: treat unknown errors as transient (give one retry)
  // This is safer than failing immediately on unexpected errors
  return {
    category: 'transient',
    message,
    originalError: error,
  };
}

/**
 * Options for the retry wrapper
 */
export interface RetryOptions {
  /** Operation name for logging */
  operationName: string;
  /** Delay before retry in milliseconds (default: 1000ms) */
  retryDelayMs?: number;
  /** Custom logger prefix (default: '[Retry]') */
  logPrefix?: string;
  /** Total attempts, including the first call (default: 2). */
  maxAttempts?: 1 | 2;
}

/**
 * Result of a retryable operation
 */
export interface RetryResult<T> {
  success: boolean;
  result?: T;
  error?: string;
  /** Number of attempts made (1 = succeeded first try, 2 = succeeded on retry) */
  attempts: number;
  /** Whether the operation was retried */
  wasRetried: boolean;
  /** Category of the final error (if failed) */
  errorCategory?: ErrorCategory;
}

/**
 * Execute an async operation with single retry for transient errors
 *
 * @param operation - The async operation to execute
 * @param options - Retry options (operation name, delay, logging)
 * @returns Result with success status, result/error, and retry metadata
 *
 * @example
 * ```typescript
 * const result = await withRetry(
 *   () => provider.moderateText(text),
 *   { operationName: 'text-moderation' }
 * );
 *
 * if (result.success) {
 *   return result.result;
 * } else {
 *   throw new Error(result.error);
 * }
 * ```
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
): Promise<RetryResult<T>> {
  const {
    operationName,
    retryDelayMs = 1000,
    logPrefix = '[Retry]',
    maxAttempts = 2,
  } = options;

  let attempts = 0;

  // First attempt
  attempts++;
  try {
    const result = await operation();
    return {
      success: true,
      result,
      attempts,
      wasRetried: false,
    };
  } catch (firstError) {
    const classified = classifyError(firstError);

    // Log the first failure
    console.warn(
      `${logPrefix} ${operationName} failed (attempt ${attempts}):`,
      {
        category: classified.category,
        message: classified.message,
      },
    );

    // Permanent errors and explicitly single-attempt operations fail without
    // another provider submission. The latter is required when a transport
    // error could hide a billable provider execution.
    if (classified.category === 'permanent' || maxAttempts === 1) {
      console.error(`${logPrefix} ${operationName} failed, not retrying`);
      return {
        success: false,
        error: classified.message,
        attempts,
        wasRetried: false,
        errorCategory: classified.category,
      };
    }

    // Transient error - wait and retry once
    console.log(
      `${logPrefix} ${operationName} transient error, retrying in ${retryDelayMs}ms...`,
    );
    await sleep(retryDelayMs);

    // Second attempt (retry)
    attempts++;
    try {
      const result = await operation();
      console.log(
        `${logPrefix} ${operationName} succeeded on retry (attempt ${attempts})`,
      );
      return {
        success: true,
        result,
        attempts,
        wasRetried: true,
      };
    } catch (retryError) {
      const retryClassified = classifyError(retryError);

      console.error(
        `${logPrefix} ${operationName} failed on retry (attempt ${attempts}):`,
        {
          category: retryClassified.category,
          message: retryClassified.message,
        },
      );

      return {
        success: false,
        error: retryClassified.message,
        attempts,
        wasRetried: true,
        errorCategory: retryClassified.category,
      };
    }
  }
}

/**
 * Sleep for a specified duration
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
