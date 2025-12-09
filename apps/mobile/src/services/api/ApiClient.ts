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
import { ApiErrorHandler } from './ApiErrorHandler';
import { ApiStateManager } from './ApiStateManager';
import { AuthService } from '@/core/features/user-account/services/AuthService';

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
  private stateManager = ApiStateManager.getInstance();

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
   * Make an authenticated API request
   */
  public async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    try {
      const token = await this.getAuthToken();
      const url = buildApiUrl(path);

      // Generate correlationId for backend tracing
      const correlationId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Correlation-ID': correlationId,
          'X-Timezone': this.getUserTimezone(),
        },
        body: body ? JSON.stringify(body) : undefined,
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

        // Handle 401 AUTH_INVALID by signing out (triggers redirect to login)
        if (response.status === 401 && typeof errorData === 'object' && errorData !== null) {
          const authError = errorData as { code?: string };
          if (authError.code === 'AUTH_INVALID' || authError.code === 'AUTH_REQUIRED') {
            await AuthService.logout();
            throw new Error('Session expired');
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
      return this.stateManager.convertDatesToObjects(data);
    } catch (error) {
      // If it's already a SanitizedApiError, re-throw it
      if (error instanceof SanitizedApiError) {
        throw error;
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
