/**
 * Liveness primitives — shared between the ping route and the reaper.
 *
 * A client on an idle (but actively viewed) SSE stream sends periodic
 * liveness pings. The receiving backend instance may not own the stream
 * (Cloud Run can route the ping to instance B while the stream lives on
 * instance A), so the signal must pass through shared Redis state: each
 * accepted ping writes a short-TTL key that the owning instance reads
 * during its heartbeat sweep.
 *
 * The key is derived from the connection id plus the verified Firebase uid.
 * The client never sends the digest — the server computes it — so a client
 * cannot refresh liveness for a connection it does not own. Both the route
 * and the reaper MUST derive the key through {@link livenessKey}; the
 * golden-vector test pins the format so the two call sites cannot drift.
 */

import { createHash } from 'node:crypto';

/** Redis key prefix for liveness presence keys. */
export const LIVENESS_KEY_PREFIX = 'sse:live:';

/**
 * Upper bound on an accepted connection id. The server-generated id is
 * `${firebaseUid}_${timestamp}_${random}`; a Firebase uid is 128 chars max,
 * so 256 leaves comfortable headroom while rejecting absurd payloads before
 * they reach Redis.
 */
export const MAX_CONNECTION_ID_LENGTH = 256;

/**
 * Digest identifying a (connection, user) pair. base64url so it is safe as a
 * Redis key fragment. The NUL separator keeps adjacent fields distinct so
 * `(fbuid1, 23_x)` and `(fbuid12, 3_x)` map to different digests. (Neither a
 * connection id nor a Firebase uid ever contains a NUL byte.)
 */
export function livenessDigest(
  connectionId: string,
  firebaseUid: string,
): string {
  return createHash('sha256')
    .update(`${connectionId}\0${firebaseUid}`)
    .digest('base64url');
}

/** Full Redis key for a (connection, user) liveness presence marker. */
export function livenessKey(connectionId: string, firebaseUid: string): string {
  return `${LIVENESS_KEY_PREFIX}${livenessDigest(connectionId, firebaseUid)}`;
}

/**
 * Shape validation for a connection id supplied by a client.
 *
 * Ownership is enforced by the liveness key derivation, not by the id string:
 * `livenessKey(connectionId, verifiedFirebaseUid)` must match the key the
 * owning instance precomputed for the live stream. That lets the connection id
 * remain opaque while still rejecting empty, non-string, or absurdly large
 * payloads before they reach Redis.
 */
export function isValidConnectionId(
  connectionId: unknown,
): connectionId is string {
  return (
    typeof connectionId === 'string' &&
    connectionId.length > 0 &&
    connectionId.length <= MAX_CONNECTION_ID_LENGTH
  );
}

/**
 * Strict legacy helper for callers that intentionally want to enforce the
 * current server-generated `${firebaseUid}_...` id prefix.
 */
export function isValidConnectionIdForUser(
  connectionId: unknown,
  firebaseUid: string,
): connectionId is string {
  return (
    isValidConnectionId(connectionId) &&
    connectionId.startsWith(`${firebaseUid}_`)
  );
}
