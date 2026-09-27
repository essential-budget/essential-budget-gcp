/**
 * ApiClient - Handles all HTTP communication with the backend
 *
 * Responsibilities:
 * - Authenticated fetch with Firebase token
 * - Error sanitization and handling
 * - Rate limit detection (Cloud Armor masking as CORS errors)
 * - Explicit 429 rate limit handling
 * - Timezone header injection
 *
 * This is a low-level client used by ApiService for all HTTP calls.
 */

import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { ApiErrorHandler } from '@eb-app/sse-client';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { withFetchTimeoutAndRetry, TimeoutError } from '@/utils/asyncUtils';
import { VersionConflictError } from '@eb-app/sse-client';
import { DateUtils } from '@my-eb-app/shared';
import { parseConflictModifiedBy } from '@my-eb-app/shared/schemas';
import { clientEnvironmentFields } from '@/core/features/error-logging/utils/frontendErrorPayload';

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
 * SanitizedApiError codes that must never be retried. Exported so callers
 * with their own retry loops (e.g. the receipt batch upload orchestrator)
 * classify failures the same way: these are terminal 4xx-class outcomes
 * (premium/quota/validation), not transient.
 */
export const NEVER_RETRY_CODES = [
  'RATE_LIMITED',
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'UNPROCESSABLE',
  'PREFLIGHT_FAILED',
] as const;

/**
 * Dispatch a global event for rate limit errors
 * This allows the App component to show a toast notification
 */
function dispatchRateLimitEvent(message: string): void {
  window.dispatchEvent(
    new CustomEvent('api:rate-limit', { detail: { message } }),
  );
}

/**
 * HTTP client for authenticated API requests
 */
/** Request history entry for rate limit detection */
interface RequestHistoryEntry {
  timestamp: number;
  failed: boolean;
  /** "METHOD /path" of a failed request, for the rate-limit diagnostic report. */
  path?: string;
  /** Classified failure reason (TIMEOUT / FETCH_FAILED / PREFLIGHT_FAILED / ...). */
  errorName?: string;
}

export class ApiClient {
  private static instance: ApiClient;

  private errorHandler = new ApiErrorHandler();

  // Request history for rate limit detection (keep last 20 requests)
  private requestHistory: RequestHistoryEntry[] = [];
  private readonly MAX_HISTORY_SIZE = 20;
  // Debounce for the rate-limit diagnostic report: at most one per cascade.
  private lastRateLimitReportTs = 0;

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
    options?: {
      timeoutMs?: number;
      maxRetries?: number;
      correlationId?: string;
    },
  ): Promise<T> {
    const correlationId = options?.correlationId;
    // Mutations are not auto-retried (C-M5): a timed-out POST that actually
    // committed would be re-sent (duplicate-create risk), and each retry adds
    // ~1s+ that previously guaranteed a false SSE-confirmation timeout. The
    // optimistic UI + SSE safety net covers transient failures; callers can
    // still opt in via options.maxRetries.
    // withRetry counts TOTAL attempts, so a single non-retried attempt is 1.
    // (0 meant "never call fn at all" and broke every mutation app-wide.)
    const isIdempotent = method === 'GET' || method === 'HEAD';
    const defaultRetries = isIdempotent ? ApiClient.DEFAULT_MAX_RETRIES : 1;
    return withFetchTimeoutAndRetry(
      (signal) =>
        this.executeRequest<T>(method, path, body, signal, correlationId),
      {
        timeoutMs: options?.timeoutMs ?? ApiClient.DEFAULT_TIMEOUT_MS,
        maxRetries: options?.maxRetries ?? defaultRetries,
        retryDelayMs: 1000,
        shouldRetry: (error) => {
          // Don't retry version conflicts - they require user intervention
          if (error instanceof VersionConflictError) {
            return false;
          }
          // Don't retry on specific SanitizedApiError codes.
          //
          // Historical note: the previous version of this function checked
          // `error.code.startsWith('4')` which was dead code — SanitizedApiError
          // codes are string names like 'RATE_LIMITED', not HTTP status strings
          // like '429'. That bug meant 429s were retried for months, amplifying
          // transient Cloud Run 429s into Cloud Armor rate-limit cascades
          // (2026-04-22 incident). Enumerating explicitly now to prevent recurrence.
          if (error instanceof SanitizedApiError) {
            if (
              NEVER_RETRY_CODES.includes(
                error.code as (typeof NEVER_RETRY_CODES)[number],
              )
            ) {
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
          console.warn(
            `[ApiClient] Request failed (attempt ${attempt + 1}/3), retrying in ${delay}ms:`,
            error.message,
          );
        },
      },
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
      const requestCorrelationId =
        correlationId ??
        `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;

      const response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Correlation-ID': requestCorrelationId,
          'X-Timezone': DateUtils.getDeviceTimezone(),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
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
        // (plus modifiedBy on account conflicts)
        if (
          response.status === 409 &&
          typeof errorData === 'object' &&
          errorData !== null
        ) {
          const data = errorData as Record<string, unknown>;
          if (
            data.code === 'VERSION_CONFLICT' &&
            typeof data.currentVersion === 'number'
          ) {
            throw new VersionConflictError(
              (data.error as string) ||
                'This record changed since you opened it',
              data.currentVersion,
              data.currentData,
              // Who made the newer change (account conflicts). A malformed
              // value reads as absent, so the dialog falls back to neutral
              // copy instead of the conflict being lost.
              parseConflictModifiedBy(data.modifiedBy),
            );
          }
        }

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

      const data = await response.json();
      this.recordRequest(false);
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
        this.recordRequest(true, `${method} ${path}`, 'TIMEOUT');
        throw new SanitizedApiError(error.message, 'TIMEOUT');
      }

      // Check if this is likely a rate limit error masked as CORS
      if (this.isLikelyRateLimit(error)) {
        this.recordRequest(true, `${method} ${path}`, 'FETCH_FAILED');
        this.reportRateLimitDiagnostic(`${method} ${path}`, error);
        const message =
          'Too many requests. Please wait a moment and try again.';
        dispatchRateLimitEvent(message);
        throw new SanitizedApiError(message, 'RATE_LIMITED');
      }

      if (this.isLikelyPreflightFailure(error)) {
        this.recordRequest(true, `${method} ${path}`, 'PREFLIGHT_FAILED');
        throw new SanitizedApiError(
          'The request could not reach the server. Please try again in a moment.',
          'PREFLIGHT_FAILED',
        );
      }

      this.recordRequest(
        true,
        `${method} ${path}`,
        error instanceof Error ? error.name : 'ERROR',
      );

      // Sanitize all other errors (network failures, CORS blocks, etc.)
      const sanitized = this.errorHandler.sanitize(error);
      throw new SanitizedApiError(sanitized.message, sanitized.code);
    }
  }

  private recordRequest(
    failed: boolean,
    path?: string,
    errorName?: string,
  ): void {
    this.requestHistory.push({
      timestamp: Date.now(),
      failed,
      path,
      errorName,
    });
    if (this.requestHistory.length > this.MAX_HISTORY_SIZE) {
      this.requestHistory.shift();
    }
  }

  /**
   * Fire-and-forget diagnostic: when the rate-limit heuristic fires (a cascade
   * of failed fetches that is NOT a server 429), report which requests failed
   * and why to `/api/errors`, so the real cause (timeout vs connection reset vs
   * Cloud Armor edge 429) is captured server-side instead of only surfacing as
   * the generic "Too many requests" toast. Debounced to one report per cascade.
   *
   * Uses `fetchWithAuth` directly (not this client) so it cannot recurse through
   * the very heuristic it is reporting, and never throws.
   */
  private reportRateLimitDiagnostic(label: string, error: unknown): void {
    const now = Date.now();
    if (now - this.lastRateLimitReportTs < 60_000) return;
    this.lastRateLimitReportTs = now;

    const recentFailures = this.requestHistory
      .filter((e) => e.failed && e.timestamp > now - 60_000)
      .map((e) => `${e.path ?? '?'} [${e.errorName ?? 'error'}]`);
    const detail = error instanceof Error ? error.message : String(error);

    const payload = {
      error_name: 'ClientRateLimitHeuristic',
      error_message:
        `Rate-limit heuristic fired (no server 429). Current: ${label} - ${detail}. ` +
        `Recent failed requests (60s): ${recentFailures.join(', ') || '(none captured)'}`,
      error_stack: error instanceof Error ? (error.stack ?? null) : null,
      component_stack: null,
      url: typeof window !== 'undefined' ? window.location.href : null,
      // The one builder of these two fields (shared with the automatic error
      // sender and the in-app error log's report; same guard, same values).
      ...clientEnvironmentFields(),
    };

    void fetchWithAuth(buildApiUrl('/api/errors'), {
      method: 'POST',
      body: JSON.stringify(payload),
    }).catch(() => {
      /* diagnostic is best-effort; never block or throw */
    });
  }

  /**
   * Detect if error is likely rate limiting masked as CORS/network error.
   * When Cloud Armor rate limits a request, it blocks before CORS headers
   * are added, causing "Failed to fetch" errors in the browser.
   */
  private isLikelyRateLimit(error: unknown): boolean {
    const errorMessage = error instanceof Error ? error.message : '';
    const isFailedToFetch =
      errorMessage.includes('Failed to fetch') ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('NetworkError');

    if (!isFailedToFetch) return false;

    // 2+ "Failed to fetch" errors in 60 seconds = likely rate limiting.
    // Lowered from 3 on 2026-04-23 after the threshold let two retries
    // through before detecting the cascade, which was enough to trip
    // Cloud Armor during the incident.
    const now = Date.now();
    const recentFailures = this.requestHistory.filter(
      (entry) => entry.failed && entry.timestamp > now - 60000,
    );
    return recentFailures.length >= 2;
  }

  private isLikelyPreflightFailure(error: unknown): boolean {
    const errorMessage = error instanceof Error ? error.message : '';
    return (
      errorMessage.includes('Failed to fetch') ||
      errorMessage.includes('fetch failed') ||
      errorMessage.includes('NetworkError')
    );
  }
}
