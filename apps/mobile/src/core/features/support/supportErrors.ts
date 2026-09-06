import { formatDuration } from 'date-fns';
import { SUPPORT_STRINGS } from './supportStrings';

/**
 * The refusal envelope of `/api/support/*`, read on the client (support
 * modal A2, R13 / S13).
 *
 * The server answers `{ error, code, ...extra }` (`support-errors.ts` in the
 * backend): a 409 carries `ticketId`, a 429 `retryAfterSeconds`. The beta
 * gate answers `403 { error, code: 'AUTH_ERROR', message }`; a Zod failure
 * `400 { error: 'Invalid input', details }` with no code. The shared
 * `ApiErrorHandler.sanitize` keeps none of `retryAfterSeconds`, `ticketId`
 * or (outside 403 and 410) the code, which is why this file reads the
 * envelope itself and the sanitizer is left alone.
 */

/** The server's own codes, plus the four the client derives from a status. */
export type SupportErrorCode =
  | 'NOT_FOUND'
  | 'ATTACHMENT_INVALID'
  | 'ATTACHMENT_REJECTED'
  | 'TICKET_CLOSED'
  | 'CURSOR_INVALID'
  | 'STORAGE_UNAVAILABLE'
  | 'RATE_LIMITED'
  /** Any 403: the flag is off for this account (S8). */
  | 'AUTH_ERROR'
  /** A 400 without a support code: the body failed validation. */
  | 'INVALID_INPUT'
  /** The request never reached an answer (network, timeout). */
  | 'NETWORK'
  | 'UNKNOWN';

const SERVER_CODES: ReadonlySet<string> = new Set([
  'NOT_FOUND',
  'ATTACHMENT_INVALID',
  'ATTACHMENT_REJECTED',
  'TICKET_CLOSED',
  'CURSOR_INVALID',
  'STORAGE_UNAVAILABLE',
  'RATE_LIMITED',
]);

/** What the envelope said, typed; `body` is whatever the response parsed to. */
export interface SupportEnvelope {
  code: SupportErrorCode;
  retryAfterSeconds?: number;
  ticketId?: string;
}

function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object'
    ? (body as Record<string, unknown>)
    : {};
}

/**
 * The typed reading of a refusal: the status decides a 403 (the gate wins
 * over any code the body might carry) and a code-less 400 (validation);
 * otherwise the body's code when it is one the server defines.
 */
export function readSupportEnvelope(
  status: number,
  body: unknown,
): SupportEnvelope {
  const record = asRecord(body);
  const rawCode = typeof record.code === 'string' ? record.code : undefined;
  const envelope: SupportEnvelope = { code: resolveCode(status, rawCode) };
  if (
    typeof record.retryAfterSeconds === 'number' &&
    Number.isFinite(record.retryAfterSeconds)
  ) {
    envelope.retryAfterSeconds = record.retryAfterSeconds;
  }
  if (typeof record.ticketId === 'string') {
    envelope.ticketId = record.ticketId;
  }
  return envelope;
}

function resolveCode(status: number, rawCode?: string): SupportErrorCode {
  if (status === 403) return 'AUTH_ERROR';
  if (rawCode && SERVER_CODES.has(rawCode)) return rawCode as SupportErrorCode;
  if (status === 400) return 'INVALID_INPUT';
  if (status === 404) return 'NOT_FOUND';
  return 'UNKNOWN';
}

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * A `Retry-After` in the user's words: the largest whole unit, rounded
 * ("1 minute", "45 minutes", "2 hours", "1 day"). The unit words come from
 * `date-fns`, not from the string table, so the R6 word rule holds on the
 * table while the wait still says what it must. Anything under a minute
 * rounds up to one.
 */
export function humanizeRetryAfter(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / SECONDS_PER_MINUTE));
  if (minutes < MINUTES_PER_HOUR) return formatDuration({ minutes });
  const hours = Math.round(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return formatDuration({ hours });
  return formatDuration({ days: Math.round(hours / HOURS_PER_DAY) });
}

/** The R13 line for a refusal; the closed notice and the not-found line included. */
export function supportUserMessage(envelope: SupportEnvelope): string {
  const { errors, thread } = SUPPORT_STRINGS;
  switch (envelope.code) {
    case 'RATE_LIMITED':
      return errors.rateLimited(
        humanizeRetryAfter(envelope.retryAfterSeconds ?? SECONDS_PER_MINUTE),
      );
    case 'ATTACHMENT_INVALID':
    case 'ATTACHMENT_REJECTED':
      return errors.attachmentInvalid;
    case 'STORAGE_UNAVAILABLE':
      return errors.uploadFailed;
    case 'TICKET_CLOSED':
      return thread.closedNotice;
    case 'NOT_FOUND':
      return thread.notFound;
    case 'AUTH_ERROR':
      return errors.featureUnavailable;
    case 'INVALID_INPUT':
      return errors.invalidInput;
    case 'CURSOR_INVALID':
    case 'NETWORK':
    case 'UNKNOWN':
      return errors.generic;
  }
}
