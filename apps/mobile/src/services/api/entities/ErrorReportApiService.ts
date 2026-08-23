/**
 * ErrorReportApiService - the in-app error log's "Report Error" call.
 *
 * POSTs one log entry, with the user's optional note, to `/api/errors` as a
 * user-reported row (`user_reported: true`). The automatic senders (the global
 * error boundary, the budget service catch blocks, the API client's rate-limit
 * diagnostic) do NOT go through here: they post through `fetchWithAuth`
 * exactly as they always have (milestone decision D2). The payload itself is
 * built by `buildErrorReportPayload`, which shares the environment fields
 * with the automatic path, so the body is assembled in one place.
 *
 * The `NotificationApiService` singleton shape on `ApiClient`.
 *
 * Design: docs/core-platform/features/error-log/client-log.md ("Reporting").
 */

import { ApiClient } from '../ApiClient';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import type { ErrorLogEntry } from '@/core/features/error-logging/store/errorLog.store';
import { buildErrorReportPayload } from '@/core/features/error-logging/utils/frontendErrorPayload';

export class ErrorReportApiService {
  private static instance: ErrorReportApiService;
  private client = ApiClient.getInstance();

  private constructor() {}

  static getInstance(): ErrorReportApiService {
    if (!ErrorReportApiService.instance) {
      ErrorReportApiService.instance = new ErrorReportApiService();
    }
    return ErrorReportApiService.instance;
  }

  /**
   * Report one error log entry, with the user's note (may be empty).
   *
   * A plain POST: no entity cache, no SSE. `useApiRequest` hands this call a
   * correlation id only for SSE-confirmed or optimistic requests, so on this
   * path `ApiClient` usually generates its own; one passed explicitly is
   * forwarded unchanged.
   *
   * @param entry - The log entry to report
   * @param note - What the user typed (trimmed by the payload builder)
   * @param opts - API call options (for correlation ID tracking)
   */
  async report(
    entry: ErrorLogEntry,
    note: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.client.request<{ success: boolean }>(
      'POST',
      '/api/errors',
      buildErrorReportPayload(entry, note),
      { correlationId: opts?.correlationId },
    );
  }
}

/**
 * Singleton instance for convenience
 */
export const errorReportApi = ErrorReportApiService.getInstance();
