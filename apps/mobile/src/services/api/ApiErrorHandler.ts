/**
 * ApiErrorHandler - Sanitizes API errors for user display
 *
 * **Purpose**: Never expose internal server details to users. All errors
 * are sanitized to user-friendly messages while full details are logged
 * for debugging.
 *
 * **Security**: This is a critical security layer. Internal error messages
 * often contain sensitive information (database schema, file paths, stack
 * traces) that could help attackers. Always sanitize before showing to users.
 *
 * **Consistent Format**: All errors are returned in the same format:
 * ```typescript
 * {
 *   message: string; // User-friendly message
 *   code: string;    // Error code for programmatic handling
 * }
 * ```
 *
 * @example
 * ```typescript
 * const handler = new ApiErrorHandler();
 *
 * try {
 *   await apiCall();
 * } catch (error) {
 *   const sanitized = handler.sanitize(error);
 *   // Show sanitized.message to user
 *   // sanitized.code can be used for specific error handling
 * }
 * ```
 */

export interface SanitizedError {
  message: string;
  code: string;
}

export class ApiErrorHandler {
  /**
   * Sanitize an error for user display
   *
   * Maps various error types to user-friendly messages.
   * Logs full error details for debugging.
   *
   * @param error - Raw error from API call
   * @returns Sanitized error safe to show to users
   *
   * @example
   * ```typescript
   * // Network error
   * const error1 = new Error('Network request failed');
   * handler.sanitize(error1);
   * // Returns: { message: 'Network error. Please check your connection.', code: 'NETWORK_ERROR' }
   *
   * // HTTP 403
   * const error2 = { response: { status: 403 } };
   * handler.sanitize(error2);
   * // Returns: { message: 'You don\'t have permission to perform this action.', code: 'FORBIDDEN' }
   *
   * // HTTP 500 with internal details
   * const error3 = { response: { status: 500, data: { stack: 'Error at /db/query.ts:123' } } };
   * handler.sanitize(error3);
   * // Returns: { message: 'Server error. Please try again later.', code: 'SERVER_ERROR' }
   * // ✅ Stack trace NOT exposed to user
   * ```
   */
  sanitize(error: any): SanitizedError {
    // Log full error for debugging (never show this to user!)
    console.error('[ApiErrorHandler] Full error details:', error);

    // Check if it's an HTTP error with response
    if (error.response) {
      const status = error.response.status;
      const data = error.response.data;

      // Map HTTP status codes to user messages
      switch (status) {
        case 400:
          return {
            message: this.extractUserMessage(data) || 'Invalid request. Please check your input.',
            code: 'BAD_REQUEST',
          };

        case 401:
          return {
            message: 'Your session has expired. Please sign in again.',
            code: 'UNAUTHORIZED',
          };

        case 403:
          return {
            message: this.extractUserMessage(data) || 'You don\'t have permission to perform this action.',
            code: data?.code || 'FORBIDDEN',
          };

        case 404:
          return {
            message: 'The requested resource was not found.',
            code: 'NOT_FOUND',
          };

        case 409:
          return {
            message: this.extractUserMessage(data) || 'This action conflicts with existing data.',
            code: 'CONFLICT',
          };

        case 422:
          return {
            message: this.extractUserMessage(data) || 'Unable to process your request.',
            code: 'UNPROCESSABLE',
          };

        case 429:
          return {
            message: this.extractUserMessage(data) || 'Too many requests. Please slow down and try again.',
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

    // Check for network errors
    if (this.isNetworkError(error)) {
      return {
        message: 'Network error. Please check your connection and try again.',
        code: 'NETWORK_ERROR',
      };
    }

    // Check for timeout errors
    if (this.isTimeoutError(error)) {
      return {
        message: 'Request timed out. Please try again.',
        code: 'TIMEOUT',
      };
    }

    // Check for abort errors (user cancelled)
    if (this.isAbortError(error)) {
      return {
        message: 'Request was cancelled.',
        code: 'ABORTED',
      };
    }

    // Generic error fallback
    const message = error?.message || 'An unexpected error occurred.';

    // Sanitize the message (remove any potential sensitive info)
    const sanitizedMessage = this.sanitizeMessage(message);

    return {
      message: sanitizedMessage,
      code: 'UNKNOWN_ERROR',
    };
  }

  /**
   * Extract user-safe message from error data
   *
   * Backend may include a 'message' field intended for users.
   * This extracts it if present and safe to show.
   */
  private extractUserMessage(data: any): string | null {
    if (!data) return null;

    // Check for common message fields
    const message = data.message || data.error || data.msg;

    if (typeof message === 'string' && message.length > 0 && message.length < 200) {
      // Basic sanitization - don't show messages with sensitive keywords
      const sensitive = ['stack', 'trace', 'path', 'file:', 'line:', 'column:', 'at '];
      const hasSensitive = sensitive.some(keyword =>
        message.toLowerCase().includes(keyword.toLowerCase())
      );

      if (!hasSensitive) {
        return message;
      }
    }

    return null;
  }

  /**
   * Sanitize error messages to remove sensitive information
   */
  private sanitizeMessage(message: string): string {
    // Remove file paths
    message = message.replace(/\/[\w/-]+\.[\w]+/g, '[file]');

    // Remove line/column numbers
    message = message.replace(/:\d+:\d+/g, '');

    // Remove stack trace indicators
    message = message.replace(/at\s+[\w.]+/g, '');

    // If message is too technical or long, use generic message
    if (message.length > 200 || message.includes('Error:') || message.includes('Exception')) {
      return 'An error occurred. Please try again.';
    }

    return message;
  }

  /**
   * Check if error is a network error
   */
  private isNetworkError(error: any): boolean {
    if (!error) return false;

    const message = error.message || '';
    const networkKeywords = [
      'network',
      'offline',
      'ECONNREFUSED',
      'ENOTFOUND',
      'ENETUNREACH',
      'ETIMEDOUT',
      'fetch failed',
    ];

    return networkKeywords.some(keyword =>
      message.toLowerCase().includes(keyword.toLowerCase())
    );
  }

  /**
   * Check if error is a timeout error
   */
  private isTimeoutError(error: any): boolean {
    if (!error) return false;

    const message = error.message || '';
    const code = error.code || '';

    return (
      message.toLowerCase().includes('timeout') ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNABORTED'
    );
  }

  /**
   * Check if error is an abort error (request cancelled)
   */
  private isAbortError(error: any): boolean {
    if (!error) return false;

    const message = error.message || '';
    const name = error.name || '';

    return (
      name === 'AbortError' ||
      message.includes('abort') ||
      message.includes('cancel')
    );
  }

  /**
   * Get a user-friendly error title based on error code
   *
   * Useful for toast notifications or error dialogs.
   *
   * @param code - Error code from sanitize()
   * @returns User-friendly title
   *
   * @example
   * ```typescript
   * const error = handler.sanitize(rawError);
   * const title = handler.getErrorTitle(error.code);
   *
   * showToast({
   *   title: title,  // "Network Error", "Server Error", etc.
   *   message: error.message
   * });
   * ```
   */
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
}
