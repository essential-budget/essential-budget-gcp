import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { bodyLimit } from 'hono/body-limit';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { verifyAuth } from '../lib/firebase-admin';
import { redisService } from '../services/redis';
import { checkRateLimit } from '../utils/rate-limiter';
import { livenessKey, isValidConnectionId } from '@eb-app/sse-server';

/**
 * SSE liveness ping.
 *
 * A client on an idle-but-viewed stream (solo budget, no events) pings every
 * ~25s so the backend can tell it apart from a client that vanished. Each ping
 * refreshes a short-TTL Redis key the owning instance reads during its reap
 * sweep; see docs/core-platform/features/realtime-updates/CONNECTION_MANAGEMENT.md.
 *
 * Mounted as its OWN sub-app BEFORE the full-auth `sseApp`. It must not sit
 * behind `sseApp.use('*', authMiddleware)`: that would run the DB-backed auth
 * pipeline (user lookup, geoblocking, login recording) on every ping. The
 * lightweight Firebase-only auth below is attached to the /ping route only, so
 * a fall-through GET /stream is never touched by it and still hits the full
 * auth on sseApp.
 */

// Liveness TTL (~90s): comfortably longer than the ~25s ping cadence so a
// couple of dropped pings do not cause a false reap, yet far shorter than the
// 5-minute reap so a client that truly stops pinging is reaped on schedule.
const LIVENESS_TTL_SECONDS = 90;

// ~30 pings/min/user leaves headroom for ~5 connections at a 25s cadence plus
// reconnect bursts. checkRateLimit fails closed (Redis down => not allowed),
// which surfaces as a 429 the client treats as inert.
const PING_RATE_LIMIT = { maxRequests: 30, windowSeconds: 60 } as const;

const CONNECTION_ID_HEADER = 'X-SSE-Connection-ID';

// A well-formed ping body is a few hundred bytes at most (a ~256-char
// connectionId). bodyLimit enforces this cap by counting bytes off the request
// stream, so it holds for chunked/headerless requests too, not just when a
// Content-Length header is present.
const MAX_BODY_BYTES = 1024;

// Reject oversized bodies before they are read/parsed. Returns 400 (not the
// default 413) to keep one taxonomy: any malformed/oversized ping input is a
// 400 the client treats as inert.
const pingBodyLimit = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => c.json({ error: 'Body too large' }, 400),
});

/**
 * Firebase-only auth: verify the ID token and expose the decoded token, with
 * none of the DB-backed work `requireAuth` does. Security posture matches the
 * stream/ack routes: `verifyAuth` does not `checkRevoked`. A disabled user's
 * ping only refreshes a digest no owning instance reads unless a live stream
 * with that id exists, and disable both closes live streams (user:disabled
 * fanout) and blocks token refresh, so a stale ping cannot revive a stream.
 */
const firebaseOnlyAuth = createMiddleware<{
  Variables: { user: DecodedIdToken };
}>(async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  try {
    const decoded = await verifyAuth(authHeader.substring(7));
    c.set('user', decoded);
  } catch {
    return c.json({ error: 'Invalid authentication' }, 401);
  }
  return next();
});

const pingApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

pingApp.post('/ping', firebaseOnlyAuth, pingBodyLimit, async (c) => {
  const firebaseUid = c.get('user').uid;

  let connectionId: unknown = c.req.header(CONNECTION_ID_HEADER);

  // Current clients send the connection id in a header so liveness pings do
  // not depend on JSON body parsing through the browser/load-balancer/runtime
  // stack. Keep the JSON fallback for already-open clients on older app builds.
  if (connectionId === undefined) {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    connectionId = (body as { connectionId?: unknown } | null)?.connectionId;
  }

  // Validate shape only. Ownership is enforced by deriving the liveness key
  // with the verified Firebase uid, so the client-supplied id can stay opaque.
  if (!isValidConnectionId(connectionId)) {
    return c.json({ error: 'Invalid connectionId' }, 400);
  }

  const rate = await checkRateLimit(`sse-ping:${firebaseUid}`, PING_RATE_LIMIT);
  if (!rate.allowed) {
    return c.json({ error: 'Too many requests' }, 429);
  }

  try {
    await redisService.setLiveness(
      livenessKey(connectionId, firebaseUid),
      LIVENESS_TTL_SECONDS,
    );
  } catch (error) {
    console.error('[SSE] Failed to write liveness key:', error);
    return c.json({ error: 'Liveness write failed' }, 500);
  }

  // 204: accepted. Never 404 for "unknown connection" — the receiving instance
  // may not own the stream, and a 404 would be indistinguishable to the client
  // from an old backend revision without this route.
  return c.body(null, 204);
});

export default pingApp;
