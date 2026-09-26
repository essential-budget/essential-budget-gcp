import type { MiddlewareHandler } from 'hono';

const CORS_ALLOW_METHODS = 'GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD';
// X-Notification-Ids is a temporary fallback for already-deployed 1.9.6 clients.
// Remove it with the matching fallback in notifications.routes.ts.
const CORS_ALLOW_HEADERS =
  'Content-Type, Authorization, Accept, Origin, User-Agent, X-Correlation-ID, X-Request-ID, X-Trace-ID, X-Timezone, X-Attestation-ID, X-SSE-Connection-ID, X-Notification-Ids';

export function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) {
    throw new Error('ALLOWED_ORIGINS environment variable is required');
  }

  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function getCorsHeaders(
  origin: string | undefined,
  allowedOrigins: readonly string[],
  options: { includeMaxAge?: boolean } = {},
): Record<string, string> | null {
  if (!origin || !allowedOrigins.includes(origin)) {
    return null;
  }

  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    Vary: 'Origin',
  };

  if (options.includeMaxAge) {
    headers['Access-Control-Max-Age'] = '86400';
  }

  return headers;
}

/**
 * The app-level CORS middleware. It MUST be the first middleware on the app:
 * a browser preflight (`OPTIONS`) carries no Authorization header, so any
 * auth, security or rate-limit middleware ahead of it would answer the
 * preflight with a non-2xx status, and the browser then blocks the real
 * request as a CORS failure ("It does not have HTTP ok status", D-148).
 *
 * - `OPTIONS` answers 204 at once, with the CORS headers (and a cacheable
 *   Max-Age) only for an allowed origin; nothing after it runs.
 * - Every other request runs the rest of the chain, then gets the CORS
 *   headers merged into whatever response the route produced. Custom
 *   responses such as the SSE stream replace earlier context headers, so the
 *   headers are applied after the route, like the security middleware.
 *
 * Pinned by `src/middleware/__tests__/cors-preflight.test.ts`, which also asserts that
 * `index.ts` registers this before any other middleware or route.
 */
export function createCorsMiddleware(
  allowedOrigins: readonly string[],
): MiddlewareHandler {
  return async (c, next) => {
    const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins, {
      includeMaxAge: true,
    });

    // Cache the preflight result so a repeated cross-origin request skips the
    // extra OPTIONS round-trip (browsers cap this: Chrome ~2h, Firefox ~24h).
    // The allowed methods/headers are static.
    if (c.req.method === 'OPTIONS') {
      if (corsHeaders) {
        for (const [name, value] of Object.entries(corsHeaders)) {
          c.header(name, value);
        }
      }

      return c.body(null, 204);
    }

    await next();

    if (corsHeaders) {
      for (const [name, value] of Object.entries(corsHeaders)) {
        c.header(name, value);
      }
    }
  };
}
