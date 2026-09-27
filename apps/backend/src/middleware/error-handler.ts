import type { Context, ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { getCorsHeaders } from './cors';

/**
 * The root app's `onError` (Hono convention), the ONE renderer of everything
 * a route or middleware throws. Hono's `compose` catches a throw at the level
 * of the handler that threw and hands it here; no upstream middleware's
 * `await next()` sees it.
 *
 * - A `VersionConflictError` is `409 { error, code, currentVersion,
 *   currentData }` (optimistic locking), plus `modifiedBy` only when the error
 *   carries one (account conflicts; the shape is `ConflictModifiedBySchema`).
 * - An `HTTPException` WITH an object `cause` is `{ error, ...cause }` at its
 *   status: the API-wide JSON envelope (`{ error, code, message? }`, plus
 *   fields such as a rate limit's `resetDate`). Every middleware refusal
 *   (`requireStaff`, `requireBetaFeature`, the rate limiter) carries its
 *   envelope this way.
 * - An `HTTPException` WITHOUT a cause falls through to `err.getResponse()`,
 *   a text/plain body. A JSON client cannot parse that: give the exception a
 *   `cause` instead of relying on this branch.
 * - Anything else is the catch-all `500`, logged, with the message exposed
 *   only in development.
 *
 * Exported as a factory so `index.ts` installs it with the real allowed
 * origins and a unit harness installs the SAME renderer (with none), rather
 * than a hand-written mirror of its shape.
 */
export function createErrorHandler(
  allowedOrigins: readonly string[],
): ErrorHandler {
  return (err, c) => {
    setCorsHeaders(c, allowedOrigins);

    if (isVersionConflictError(err)) {
      return c.json(
        {
          error: err.message,
          code: err.code,
          currentVersion: err.currentVersion,
          currentData: err.currentData,
          // Only when the repository could say who changed it (accounts).
          ...(err.modifiedBy && { modifiedBy: err.modifiedBy }),
        },
        409,
      );
    }

    if (err instanceof HTTPException) {
      const cause = err.cause as Record<string, unknown> | undefined;
      if (cause && typeof cause === 'object') {
        return c.json({ error: err.message, ...cause }, err.status);
      }
      return err.getResponse();
    }

    console.error(`Error handling request ${c.req.path}:`, err);

    return c.json(
      {
        error: 'Internal Server Error',
        message:
          process.env.NODE_ENV === 'development'
            ? err.message
            : 'An error occurred',
      },
      500,
    );
  };
}

function setCorsHeaders(c: Context, allowedOrigins: readonly string[]): void {
  const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins);
  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      c.header(name, value);
    }
  }
}
