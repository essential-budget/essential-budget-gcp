/**
 * ApiErrorHandler - Sanitizes API errors for user display
 *
 * Never expose internal server details to users. All errors are sanitized
 * to user-friendly messages while full details are logged for debugging.
 */

import type { SanitizedError } from '../types.js';

/**
 * Markers that mean a server message is leaked internals rather than copy
 * written for a user.
 *
 * `at` MUST be matched on word boundaries. It used to be the bare substring
 * `'at '`, which occurs inside "th{at} ", "wh{at} " and "form{at} ", so any
 * friendly message containing one of those ordinary words was discarded and the
 * user got the generic fallback for the status code instead. Recipe URL import
 * surfaced it, because every one of its messages begins "That...", but the reach
 * was every 400/403/409/410/422/429 in the app. `\bat\b` still catches a real
 * stack frame ("Error at Object.execute") and no longer catches English.
 */
const SENSITIVE_MARKERS: readonly RegExp[] = [
  /stack/,
  /trace/,
  /path/,
  /file:/,
  /line:/,
  /column:/,
  /\bat\s/,
];

export class ApiErrorHandler {
  sanitize(error: unknown): SanitizedError {
    const err = error as Record<string, unknown>;

    // Check if it's an HTTP error with response
    if (err?.response) {
      const response = err.response as Record<string, unknown>;
      const status = response.status as number;
      const data = response.data;

      switch (status) {
        case 400:
          return {
            message:
              this.extractUserMessage(data) ||
              'Invalid request. Please check your input.',
            code: 'BAD_REQUEST',
          };
        case 401:
          return {
            message: 'Your session has expired. Please sign in again.',
            code: 'UNAUTHORIZED',
          };
        case 403:
          return {
            message:
              this.extractUserMessage(data) ||
              "You don't have permission to perform this action.",
            code:
              ((data as Record<string, unknown>)?.code as string) ||
              'FORBIDDEN',
          };
        case 404:
          return {
            message: 'The requested resource was not found.',
            code: 'NOT_FOUND',
          };
        case 410:
          // Gone: a resource that existed has expired or been removed (e.g. an
          // expired one-time token). Preserve the server's code + message so
          // callers can show specific guidance (like "please regenerate").
          return {
            message:
              this.extractUserMessage(data) ||
              'This item is no longer available. Please try again.',
            code: ((data as Record<string, unknown>)?.code as string) || 'GONE',
          };
        case 409:
          return {
            message:
              this.extractUserMessage(data) ||
              'This action conflicts with existing data.',
            code: 'CONFLICT',
          };
        case 422:
          return {
            message:
              this.extractUserMessage(data) ||
              'Unable to process your request.',
            code: 'UNPROCESSABLE',
          };
        case 429:
          return {
            message:
              this.extractUserMessage(data) ||
              'Too many requests. Please slow down and try again.',
            code: 'RATE_LIMITED',
          };
        case 500:
        case 502:
        case 503:
        case 504:
          return {
            message: 'Server error. Please try again later.',
            code: 'SERVER_ERROR',
          };
        default:
          return {
            message: `Request failed with status ${status}.`,
            code: 'HTTP_ERROR',
          };
      }
    }

    if (this.isNetworkError(err)) {
      return {
        message: 'Network error. Please check your connection and try again.',
        code: 'NETWORK_ERROR',
      };
    }

    if (this.isTimeoutError(err)) {
      return {
        message: 'Request timed out. Please try again.',
        code: 'TIMEOUT',
      };
    }

    if (this.isAbortError(err)) {
      return {
        message: 'Request was cancelled.',
        code: 'ABORTED',
      };
    }

    const message =
      (err as unknown as Error)?.message || 'An unexpected error occurred.';
    return {
      message: this.sanitizeMessage(message),
      code: 'UNKNOWN_ERROR',
    };
  }

  getErrorTitle(code: string): string {
    switch (code) {
      case 'NETWORK_ERROR':
        return 'Network Error';
      case 'TIMEOUT':
        return 'Timeout';
      case 'UNAUTHORIZED':
        return 'Session Expired';
      case 'FORBIDDEN':
        return 'Permission Denied';
      case 'NOT_FOUND':
        return 'Not Found';
      case 'BAD_REQUEST':
        return 'Invalid Request';
      case 'CONFLICT':
        return 'Conflict';
      case 'RATE_LIMITED':
        return 'Rate Limited';
      case 'SERVER_ERROR':
        return 'Server Error';
      default:
        return 'Error';
    }
  }

  private extractUserMessage(data: unknown): string | null {
    if (!data || typeof data !== 'object') return null;

    const d = data as Record<string, unknown>;
    const message = (d.message || d.error || d.msg) as string | undefined;

    if (
      typeof message === 'string' &&
      message.length > 0 &&
      message.length < 200
    ) {
      if (!this.looksLikeStackTrace(message)) {
        return message;
      }
    }

    return null;
  }

  /** Whether a server message reads as leaked internals (see SENSITIVE_MARKERS). */
  private looksLikeStackTrace(message: string): boolean {
    const lower = message.toLowerCase();
    return SENSITIVE_MARKERS.some((pattern) => pattern.test(lower));
  }

  private sanitizeMessage(message: string): string {
    let sanitized = message;
    sanitized = sanitized.replace(/\/[\w/-]+\.[\w]+/g, '[file]');
    sanitized = sanitized.replace(/:\d+:\d+/g, '');
    sanitized = sanitized.replace(/at\s+[\w.]+/g, '');

    if (
      sanitized.length > 200 ||
      sanitized.includes('Error:') ||
      sanitized.includes('Exception')
    ) {
      return 'An error occurred. Please try again.';
    }

    return sanitized;
  }

  private isNetworkError(error: unknown): boolean {
    const message = (error as Error)?.message || '';
    const networkKeywords = [
      'network',
      'offline',
      'ECONNREFUSED',
      'ENOTFOUND',
      'ENETUNREACH',
      'ETIMEDOUT',
      'fetch failed',
    ];
    return networkKeywords.some((keyword) =>
      message.toLowerCase().includes(keyword.toLowerCase()),
    );
  }

  private isTimeoutError(error: unknown): boolean {
    const err = error as Record<string, unknown>;
    const message = (err?.message as string) || '';
    const code = (err?.code as string) || '';
    return (
      message.toLowerCase().includes('timeout') ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNABORTED'
    );
  }

  private isAbortError(error: unknown): boolean {
    const err = error as Record<string, unknown>;
    const message = (err?.message as string) || '';
    const name = (err?.name as string) || '';
    return (
      name === 'AbortError' ||
      message.includes('abort') ||
      message.includes('cancel')
    );
  }
}
