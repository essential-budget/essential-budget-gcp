/**
 * HttpClient - Generic authenticated HTTP client
 *
 * Injectable auth provider (Firebase, Auth0, Clerk, custom JWT, etc.)
 * Includes correlation ID injection, error sanitization, and rate limit detection.
 */

import { ApiErrorHandler } from '../core/ApiErrorHandler.js';
import { VersionConflictError } from '../core/VersionConflictError.js';
import type {
  HttpClientConfig,
  RequestOptions,
  AuthProvider,
} from '../types.js';

export class SanitizedApiError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
    this.name = 'SanitizedApiError';
  }
}

const NEVER_RETRY_CODES = [
  'RATE_LIMITED',
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'UNPROCESSABLE',
  'PREFLIGHT_FAILED',
] as const;

interface RequestHistoryEntry {
  timestamp: number;
  failed: boolean;
  error?: string;
}

export class HttpClient {
  private errorHandler = new ApiErrorHandler();
  private requestHistory: RequestHistoryEntry[] = [];
  private readonly maxHistorySize = 20;
  private readonly config: HttpClientConfig;

  constructor(config: HttpClientConfig) {
    this.config = config;
  }

  private getBaseUrl(): string {
    return typeof this.config.baseUrl === 'function'
      ? this.config.baseUrl()
      : this.config.baseUrl;
  }

  private generateCorrelationId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
  }

  /**
   * Make an authenticated API request with timeout and retry.
   */
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    const correlationId =
      options?.correlationId ?? this.generateCorrelationId();
    const timeoutMs = options?.timeoutMs ?? this.config.timeoutMs ?? 30000;
    const maxRetries = options?.maxRetries ?? this.config.maxRetries ?? 3;

    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const result = await this.executeRequest<T>(
            method,
            path,
            body,
            controller.signal,
            correlationId,
          );
          return result;
        } finally {
          clearTimeout(timeoutId);
        }
      } catch (error) {
        lastError = error;

        // Don't retry certain errors.
        //
        // Historical note: the previous version of this function checked
        // `error.code.startsWith('4')` which was dead code — SanitizedApiError
        // codes are string names like 'RATE_LIMITED', not HTTP status strings
        // like '429'. That bug meant 429s were retried for months in the
        // mirror check in ApiClient.ts (2026-04-22 incident). Enumerating
        // explicitly now to prevent recurrence in any future consumers.
        if (error instanceof VersionConflictError) throw error;
        if (error instanceof SanitizedApiError) {
          if (
            NEVER_RETRY_CODES.includes(
              error.code as (typeof NEVER_RETRY_CODES)[number],
            )
          )
            throw error;
        }
        if ((error as Error).message === 'Session expired') throw error;

        // Retry with backoff
        if (attempt < maxRetries) {
          const delay =
            (this.config.retryDelayMs ?? 1000) * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError;
  }

  private async executeRequest<T>(
    method: string,
    path: string,
    body: unknown,
    signal: AbortSignal,
    correlationId: string,
  ): Promise<T> {
    try {
      const token = await this.config.auth.getToken();
      const url = `${this.getBaseUrl()}${path}`;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Correlation-ID': correlationId,
        ...(this.config.defaultHeaders ?? {}),
      };

      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorData: unknown = errorText;
        try {
          errorData = JSON.parse(errorText);
        } catch {
          /* keep raw */
        }

        // Handle version conflicts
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
            this.recordFailure('Version conflict');
            throw new VersionConflictError(
              (data.error as string) ||
                'This record was modified by another user',
              data.currentVersion,
              data.currentData,
            );
          }
        }

        this.recordFailure(`HTTP ${response.status}`);

        const sanitized = this.errorHandler.sanitize({
          response: { status: response.status, data: errorData },
        });

        throw new SanitizedApiError(sanitized.message, sanitized.code);
      }

      this.recordSuccess();
      return await response.json();
    } catch (error) {
      if (
        error instanceof SanitizedApiError ||
        error instanceof VersionConflictError
      ) {
        throw error;
      }

      // Check for rate limiting masked as CORS
      if (this.isLikelyRateLimit(error)) {
        this.recordFailure('Rate limit (detected)');
        throw new SanitizedApiError(
          'Too many requests. Please wait a moment and try again.',
          'RATE_LIMITED',
        );
      }

      if (this.isLikelyPreflightFailure(error)) {
        this.recordFailure('Preflight failure');
        throw new SanitizedApiError(
          'The request could not reach the server. Please try again in a moment.',
          'PREFLIGHT_FAILED',
        );
      }

      this.recordFailure((error as Error)?.message || 'Unknown error');
      const sanitized = this.errorHandler.sanitize(error);
      throw new SanitizedApiError(sanitized.message, sanitized.code);
    }
  }

  private recordSuccess(): void {
    this.requestHistory.push({ timestamp: Date.now(), failed: false });
    if (this.requestHistory.length > this.maxHistorySize)
      this.requestHistory.shift();
  }

  private recordFailure(error: string): void {
    this.requestHistory.push({ timestamp: Date.now(), failed: true, error });
    if (this.requestHistory.length > this.maxHistorySize)
      this.requestHistory.shift();
  }

  private isLikelyRateLimit(error: unknown): boolean {
    const message = (error as Error)?.message || '';
    const isFailedToFetch =
      message.includes('Failed to fetch') ||
      message.includes('fetch failed') ||
      message.includes('NetworkError');

    if (!isFailedToFetch) return false;

    const now = Date.now();
    const recentFailures = this.requestHistory.filter(
      (entry) => entry.failed && entry.timestamp > now - 60000,
    );

    return recentFailures.length >= 3;
  }

  private isLikelyPreflightFailure(error: unknown): boolean {
    const message = (error as Error)?.message || '';
    return (
      message.includes('Failed to fetch') ||
      message.includes('fetch failed') ||
      message.includes('NetworkError')
    );
  }
}
