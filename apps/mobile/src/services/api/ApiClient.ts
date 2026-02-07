/**
 * ApiClient - Handles all HTTP communication with the backend
 *
 * Responsibilities:
 * - Authenticated fetch with Firebase token
 * - Error sanitization and handling
 * - Rate limit detection (Cloud Armor masking as CORS errors)
 * - Request history tracking
 * - Timezone header injection
 *
 * This is a low-level client used by ApiService for all HTTP calls.
 */

import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import { ApiErrorHandler } from '@eb-app/sse-client';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { withFetchTimeoutAndRetry, TimeoutError } from '@/utils/asyncUtils';
import { VersionConflictError } from '@eb-app/sse-client';

/**
 * Request history entry for rate limit detection
 */
interface RequestHistoryEntry {
  timestamp: number;
  failed: boolean;
  error?: string;
}

/**
 * Custom error class for sanitized API errors
 */
export class SanitizedApiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = 'SanitizedApiError';
  }
}

/**
 * Dispatch a global event for rate limit errors
 * This allows the App component to show a toast notification
 */
function dispatchRateLimitEvent(message: string): void {
  window.dispatchEvent(
    new CustomEvent('api:rate-limit', { detail: { message } })
  );
}


/**
 * HTTP client for authenticated API requests
 */
export class ApiClient {
  private static instance: ApiClient;

  private errorHandler = new ApiErrorHandler();

  // Request history for rate limit detection (keep last 20 requests)
  private requestHistory: RequestHistoryEntry[] = [];
  private readonly MAX_HISTORY_SIZE = 20;

  private constructor() {}

  static getInstance(): ApiClient {
    if (!ApiClient.instance) {
      ApiClient.instance = new ApiClient();
    }
    return ApiClient.instance;
  }

  /**
   * Get the current authentication token
   */
  private async getAuthToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Not authenticated');
    }
    return user.getIdToken();
  }

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  /**
   * Options for API requests
   */
  public static readonly DEFAULT_TIMEOUT_MS = 30000;
  public static readonly DEFAULT_MAX_RETRIES = 3;

  /**
   * Make an authenticated API request with timeout and retry
   */
  public async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: { timeoutMs?: number; maxRetries?: number; correlationId?: string },
  ): Promise<T> {
    const correlationId = options?.correlationId;
    return withFetchTimeoutAndRetry(
      (signal) => this.executeRequest<T>(method, path, body, signal, correlationId),
      {
        timeoutMs: options?.timeoutMs ?? ApiClient.DEFAULT_TIMEOUT_MS,
        maxRetries: options?.maxRetries ?? ApiClient.DEFAULT_MAX_RETRIES,
        retryDelayMs: 1000,
        shouldRetry: (error) => {
          // Don't retry version conflicts - they require user intervention
          if (error instanceof VersionConflictError) {
            return false;
          }
          // Don't retry on certain errors
          if (error instanceof SanitizedApiError) {
            // Don't retry client errors (4xx) except 408 (timeout) and 429 (rate limit)
            if (error.code.startsWith('4') && error.code !== '408' && error.code !== '429') {
              return false;
            }
            // Don't retry auth errors
            if (error.code === 'UNAUTHORIZED' || error.code === 'FORBIDDEN') {
              return false;
            }
          }
          // Don't retry session expired
          if (error.message === 'Session expired') {
            return false;
          }
          return true;
        },
        onRetry: (error, attempt, delay) => {
          console.warn(`[ApiClient] Request failed (attempt ${attempt + 1}/3), retrying in ${delay}ms:`, error.message);
        },
      }
    );
  }

  /**
   * Execute a single request (no timeout/retry - handled by wrapper)
   */
  private async executeRequest<T>(
    method: string,
    path: string,
    body: unknown,
    signal: AbortSignal,
    correlationId?: string,
  ): Promise<T> {
    try {
      const token = await this.getAuthToken();
      const url = buildApiUrl(path);

      // Use provided correlationId or generate one for backend tracing
      const requestCorrelationId = correlationId ?? `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Correlation-ID': requestCorrelationId,
          'X-Timezone': this.getUserTimezone(),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });

      if (!response.ok) {
        const errorText = await response.text();

        // Try to parse error response as JSON for better error messages
        let errorData: unknown = errorText;
        try {
          errorData = JSON.parse(errorText);
        } catch {
          // Keep as raw text if not valid JSON
        }

        // Handle ALL 401 errors by signing out (triggers redirect to login)
        // A 401 means the session is invalid - user must re-authenticate
        if (response.status === 401) {
          await AuthService.logout();
          // Don't throw a SanitizedApiError - just rethrow a simple error
          // The auth flow will handle the redirect to login
          throw new Error('Session expired');
        }

        // Handle version conflict errors (optimistic locking failure)
        // Backend returns 409 with code: 'VERSION_CONFLICT', currentVersion, and currentData
        if (response.status === 409 && typeof errorData === 'object' && errorData !== null) {
          const data = errorData as Record<string, unknown>;
          if (data.code === 'VERSION_CONFLICT' && typeof data.currentVersion === 'number') {
            this.recordRequestFailure('Version conflict');
            throw new VersionConflictError(
              (data.error as string) || 'This record was modified by another user',
              data.currentVersion,
              data.currentData,
            );
          }
        }

        // Record failure before throwing
        this.recordRequestFailure(`HTTP ${response.status}`);

        // Sanitize error before throwing
        const sanitized = this.errorHandler.sanitize({
          response: {
            status: response.status,
            data: errorData,
          },
        });

        // Dispatch global event for rate limit errors so UI can show toast
        if (response.status === 429) {
          dispatchRateLimitEvent(sanitized.message);
        }

        throw new SanitizedApiError(sanitized.message, sanitized.code);
      }

      // Record success
      this.recordRequestSuccess();

      const data = await response.json();
      return data;
    } catch (error) {
      // If it's already a SanitizedApiError, re-throw it
      if (error instanceof SanitizedApiError) {
        throw error;
      }

      // Re-throw VersionConflictError as-is (callers need to detect it)
      if (error instanceof VersionConflictError) {
        throw error;
      }

      // Convert TimeoutError to SanitizedApiError
      if (error instanceof TimeoutError) {
        this.recordRequestFailure('Request timeout');
        throw new SanitizedApiError(error.message, 'TIMEOUT');
      }

      // Check if this is likely a rate limit error masked as CORS
      if (this.isLikelyRateLimit(error)) {
        this.recordRequestFailure('Rate limit (detected)');
        const message = 'Too many requests. Please wait a moment and try again.';
        dispatchRateLimitEvent(message);
        throw new SanitizedApiError(message, 'RATE_LIMITED');
      }

      // Record failure
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.recordRequestFailure(errorMessage);

      // Sanitize all other errors
      const sanitized = this.errorHandler.sanitize(error);
      throw new SanitizedApiError(sanitized.message, sanitized.code);
    }
  }

  /**
   * Record a successful request
   */
  private recordRequestSuccess(): void {
    this.requestHistory.push({
      timestamp: Date.now(),
      failed: false,
    });

    // Keep only last N requests
    if (this.requestHistory.length > this.MAX_HISTORY_SIZE) {
      this.requestHistory.shift();
    }
  }

  /**
   * Record a failed request
   */
  private recordRequestFailure(error: string): void {
    this.requestHistory.push({
      timestamp: Date.now(),
      failed: true,
      error,
    });

    // Keep only last N requests
    if (this.requestHistory.length > this.MAX_HISTORY_SIZE) {
      this.requestHistory.shift();
    }
  }

  /**
   * Detect if error is likely rate limiting masked as CORS/network error
   *
   * When Cloud Armor rate limits a request, it blocks it before CORS headers
   * are added, causing the browser to throw "Failed to fetch" (appears as CORS error).
   *
   * Pattern: Multiple "Failed to fetch" errors in quick succession = rate limiting
   */
  private isLikelyRateLimit(error: unknown): boolean {
    const errorMessage = error instanceof Error ? error.message : '';

    // Must be a "Failed to fetch" error
    const isFailedToFetch =
      errorMessage.includes('Failed to fetch') ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('NetworkError');

    if (!isFailedToFetch) {
      return false;
    }

    // Check recent failures (last 60 seconds)
    const now = Date.now();
    const recentFailures = this.requestHistory.filter(
      (entry) => entry.failed && entry.timestamp > now - 60000,
    );

    // If we see 3+ failures in 60 seconds with "Failed to fetch",
    // it's likely rate limiting, not a network issue
    return recentFailures.length >= 3;
  }
}
