import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { getCorrelationId } from '../middleware/correlationId';
import { SupportRepositoryError } from '../repositories/support.repository';
import { SupportAttachmentError } from '../services/support-attachment.service';

/**
 * The support routers' refusals (support tickets A1, slice plan decision 6,
 * milestone S10): every domain error is an `HTTPException` carrying
 * `cause.code`, rendered as `{ error, code, ...extra }`.
 *
 * ONE ENVELOPE, TWO RENDERERS. In production the app's `onError`
 * (`index.ts`) renders an `HTTPException` with a `cause` as
 * `{ error: message, ...cause }`. A router exercised on its own (the unit
 * tests call `app.request` with no `onError`) falls back to Hono's default
 * handler, which returns the exception's own `res`. `refuse` builds both
 * from the same values, so the response a unit test sees is the response
 * production sends, and a header set on the context before the throw
 * (`Retry-After` on a 429) reaches both: `c.json` reads the context's
 * prepared headers each time it builds a response.
 *
 * Status per code: `NOT_FOUND` 404 (every ownership miss, every malformed
 * id, every staff zero-row read or write), `ATTACHMENT_INVALID` 400,
 * `ATTACHMENT_REJECTED` 400, `TICKET_CLOSED` 409 with `ticketId`,
 * `CURSOR_INVALID` 400, `STORAGE_UNAVAILABLE` 502, `RATE_LIMITED` 429.
 *
 * A 5xx IS THE SERVER'S FAULT, SO THE SERVER LOG GETS THE DETAIL. A 4xx
 * tells the caller what they did; a 5xx tells them only that the server
 * could not (`STORAGE_UNAVAILABLE`'s fixed message), because the underlying
 * error names the object path, the bucket or the service account (S7: the
 * path never leaves the server). `supportRefusal` writes that error, as the
 * domain error's `cause`, to the log with the request's correlation id, so
 * an operator can find it from the response's `X-Correlation-Id`.
 */

export type SupportErrorCode =
  | 'NOT_FOUND'
  | 'ATTACHMENT_INVALID'
  | 'ATTACHMENT_REJECTED'
  | 'TICKET_CLOSED'
  | 'CURSOR_INVALID'
  | 'STORAGE_UNAVAILABLE'
  | 'RATE_LIMITED';

const STATUS_BY_CODE: Record<SupportErrorCode, ContentfulStatusCode> = {
  NOT_FOUND: 404,
  ATTACHMENT_INVALID: 400,
  ATTACHMENT_REJECTED: 400,
  TICKET_CLOSED: 409,
  CURSOR_INVALID: 400,
  STORAGE_UNAVAILABLE: 502,
  RATE_LIMITED: 429,
};

/**
 * The refusal for `code`, ready to throw. `extra` lands beside `error` and
 * `code` in the body (a 409's `ticketId`, a 429's `retryAfterSeconds`).
 */
export function refuse(
  c: Context,
  code: SupportErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): HTTPException {
  const status = STATUS_BY_CODE[code];
  return new HTTPException(status, {
    message,
    cause: { code, ...extra },
    res: c.json({ error: message, code, ...extra }, status),
  });
}

/** The 404 every miss answers with; the body never says which check missed. */
export function notFound(c: Context, what: string): HTTPException {
  return refuse(c, 'NOT_FOUND', `${what} not found`);
}

/** A refusal the server, not the caller, is answerable for. */
function isServerFault(code: SupportErrorCode): boolean {
  return STATUS_BY_CODE[code] >= 500;
}

/** The server log's line for a 5xx refusal: what failed, under which request. */
function logServerFault(c: Context, error: Error & { code: SupportErrorCode }) {
  console.error(`[Support] ${error.code}: ${error.message}`, {
    correlationId: getCorrelationId(c),
    method: c.req.method,
    path: c.req.path,
    cause: error.cause,
  });
}

/**
 * Maps a repository or attachment-service error to its refusal, or returns
 * null for anything else (which the caller rethrows for the catch-all 500).
 * A 5xx is logged first, with its `cause`; the body carries the domain
 * message only.
 */
export function supportRefusal(
  c: Context,
  error: unknown,
): HTTPException | null {
  if (error instanceof SupportRepositoryError) {
    if (isServerFault(error.code)) logServerFault(c, error);
    return refuse(
      c,
      error.code,
      error.message,
      error.ticketId === undefined ? {} : { ticketId: error.ticketId },
    );
  }
  if (error instanceof SupportAttachmentError) {
    if (isServerFault(error.code)) logServerFault(c, error);
    return refuse(c, error.code, error.message);
  }
  return null;
}

/**
 * Runs `work` and turns a domain error into its refusal; anything else
 * propagates unchanged (the app's catch-all 500).
 */
export async function refusing<T>(
  c: Context,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw supportRefusal(c, error) ?? error;
  }
}
