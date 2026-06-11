import { createMiddleware } from 'hono/factory';

/**
 * Default Cache-Control guard for API responses (Phase 8a, finding B-L2).
 *
 * The compression rollout puts Cloud CDN (cache mode USE_ORIGIN_HEADERS) in
 * front of the API. Nothing may be cached unless a route explicitly opts in:
 * with this guard, "no header" can never be misread as cacheable, so a
 * future route emitting public cache headers by accident is the only way
 * per-user JSON could ever land in a shared cache.
 *
 * Routes that set their own Cache-Control (e.g. the SSE stream) are left
 * untouched.
 */
export const defaultCacheControl = createMiddleware(async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) {
    c.res.headers.set('Cache-Control', 'private, no-store');
  }
});
