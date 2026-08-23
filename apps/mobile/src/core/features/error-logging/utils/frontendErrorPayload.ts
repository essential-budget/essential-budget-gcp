/**
 * The `POST /api/errors` payload, built in one place.
 *
 * Three senders share this module: the automatic path
 * (`ApiErrorRepository.sendToBackend`, which posts the seven original fields
 * and nothing else: milestone decision D2) and the API client's rate-limit
 * diagnostic (`ApiClient.reportRateLimitDiagnostic`) take their `user_agent`
 * and `app_version` from `clientEnvironmentFields()`, and the user-initiated
 * "Report Error" action in the in-app error log builds its whole body with
 * `buildErrorReportPayload(entry, note)`. Nothing else in `apps/mobile`
 * reads `navigator.userAgent` or `VITE_APP_VERSION` for this payload.
 *
 * Design: docs/core-platform/features/error-log/client-log.md ("Reporting").
 */

import {
  FRONTEND_ERROR_MESSAGE_MAX,
  FRONTEND_ERROR_NAME_MAX,
  FRONTEND_ERROR_STACK_MAX,
  FRONTEND_ERROR_URL_MAX,
  type FrontendError,
} from '@my-eb-app/shared/schemas';
import type { ErrorLogEntry } from '../store/errorLog.store';

/** The two environment fields every frontend error row carries. */
export type ClientEnvironmentFields = Pick<
  FrontendError,
  'user_agent' | 'app_version'
>;

/**
 * The browser's user agent (`'unknown'` where there is no `navigator`, the
 * guard the rate-limit diagnostic always had) and the app version this build
 * was made with (`'unknown'` when the build carries none).
 */
export function clientEnvironmentFields(): ClientEnvironmentFields {
  return {
    user_agent:
      typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    app_version: import.meta.env.VITE_APP_VERSION || 'unknown',
  };
}

/**
 * The body "Report Error" posts for one log entry.
 *
 * - `url` is the entry's URL, captured when the error was shown, not the page
 *   the user is on when they report it.
 * - `error_stack` carries the entry's technical detail (the stack, or the
 *   sanitized code and raw message for an API error), which is what the
 *   automatic path sends for the same error; the report never has a component
 *   stack.
 * - Every capped text field is cut to its wire cap (`FRONTEND_ERROR_NAME_MAX`,
 *   `FRONTEND_ERROR_MESSAGE_MAX`, `FRONTEND_ERROR_STACK_MAX`,
 *   `FRONTEND_ERROR_URL_MAX`), so a report can never be refused for the length
 *   of text the user did not write; the automatic path sends its text uncut
 *   and a too-long field is simply dropped there, which a fire-and-forget
 *   sender can afford and a button the user pressed cannot.
 * - `user_note` is the trimmed note, `null` when empty (the server stores an
 *   empty note as NULL either way; sending `null` says so on the wire).
 * - `user_reported: true` marks the row as user-initiated; the automatic path
 *   never sends the field.
 */
export function buildErrorReportPayload(
  entry: ErrorLogEntry,
  note: string,
): FrontendError {
  return {
    error_name: entry.name.slice(0, FRONTEND_ERROR_NAME_MAX),
    error_message: entry.message.slice(0, FRONTEND_ERROR_MESSAGE_MAX),
    error_stack: entry.detail?.slice(0, FRONTEND_ERROR_STACK_MAX) ?? null,
    component_stack: null,
    url: entry.url.slice(0, FRONTEND_ERROR_URL_MAX),
    ...clientEnvironmentFields(),
    user_note: note.trim() || null,
    user_reported: true,
  };
}
