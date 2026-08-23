/**
 * The technical detail the in-app error log records beside a danger toast's
 * message: what `presentError` and `presentApiError` in
 * `core/hooks/useAppToast.ts` hand to `present()` as `logDetail`, and what the
 * detail dialog shows on demand (and "Report Error" sends as `error_stack`).
 *
 * Two pure functions, no React: kept with the other error-log utilities
 * rather than in the hook file, which keeps only the `present()` hook-in.
 * Design: docs/core-platform/features/error-log/client-log.md ("The capture
 * point").
 */

import type { SanitizedError } from '@eb-app/sse-client';

/**
 * App-level detail recorded with a danger toast. Never reaches Ionic: it is
 * for the error log's detail dialog (and what "Report Error" sends), not for
 * the toast.
 */
export interface ToastLogDetail {
  /** `error.name`, `'Error'` for a plain string, the sanitized code for an API error. */
  name: string;
  /** Stack / code / raw message / HTTP status, or null when only a message existed. */
  detail: string | null;
}

/**
 * The log detail for `presentError`'s input: an `Error` carries its name and
 * its stack (or message when there is no stack); a string or anything else
 * carries nothing beyond the message.
 */
export function logDetailForError(errorOrMessage: unknown): ToastLogDetail {
  if (errorOrMessage instanceof Error) {
    return {
      name: errorOrMessage.name,
      detail: errorOrMessage.stack ?? errorOrMessage.message,
    };
  }
  return { name: 'Error', detail: null };
}

/**
 * The log detail for `presentApiError`: the sanitized code, then the raw
 * error's own message when it differs from the displayed one, then
 * `HTTP <status>` when the raw error carries `response.status`, joined with
 * newlines.
 *
 * "Sanitized code" is the code `ApiClient`'s sanitizer already assigned when
 * the raw error is a `SanitizedApiError` (it carries a string `code`, e.g.
 * SERVER_ERROR); re-sanitizing such an error yields only UNKNOWN_ERROR
 * because it has no response, which would lose the one thing worth keeping.
 * Any other error takes the code `ApiErrorHandler.sanitize` gives it.
 */
export function logDetailForApiError(
  error: unknown,
  sanitized: SanitizedError,
): ToastLogDetail {
  const raw = (error ?? undefined) as
    | { code?: unknown; message?: unknown; response?: { status?: unknown } }
    | undefined;
  const code =
    typeof raw?.code === 'string' && raw.code.length > 0
      ? raw.code
      : sanitized.code;
  const lines = [code];
  if (
    typeof raw?.message === 'string' &&
    raw.message.length > 0 &&
    raw.message !== sanitized.message
  ) {
    lines.push(raw.message);
  }
  const status = raw?.response?.status;
  if (typeof status === 'number') lines.push(`HTTP ${status}`);
  return { name: code, detail: lines.join('\n') };
}
