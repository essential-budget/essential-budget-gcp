/**
 * Service-to-service routes for the scheduled-jobs project.
 *
 * Scheduled jobs run in `your-jobs-project`, deliberately isolated from the API
 * project. Everything they need is reachable cross-project on IAM alone
 * EXCEPT Redis: Memorystore sits on a private-service-access range inside the
 * API project's VPC. This is the one thing a job cannot do for itself, so the
 * API does it on the job's behalf, through exactly one endpoint.
 *
 * SECURITY. A shared token that can publish arbitrary SSE events would let a
 * holder push fabricated notifications to any user, so the token is not the
 * only control:
 *
 * - The token is compared in constant time and is never logged.
 * - The channel is pinned to `data-changes`. No other channel is reachable.
 * - The event body is validated, not forwarded blind. An event must carry a
 *   known shape, and its size is bounded.
 * - The endpoint publishes and returns. It reads nothing, writes no database
 *   row, and cannot be used to enumerate anything: the response is the same
 *   whether or not any subscriber existed.
 *
 * This does NOT put the API back in a job's critical path. A publish is a
 * live nudge to an open tab; the row it announces is already committed to
 * Postgres before the call. Callers treat failure as non-fatal.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import { redisService } from '../services/redis';
import { DATA_CHANGES_TOPIC } from '../types/events';
import type { DataChangeEvent } from '../types/events';

const internalRoutes = new Hono();

/** Largest event we will forward. A notification payload is far under this. */
const MAX_EVENT_BYTES = 64 * 1024;

/**
 * The publish envelope. `event` is `passthrough` because DataChangeEvent is a
 * broad union that the SSE layer owns; what is pinned here is that it looks
 * like a routable event at all, so a token holder cannot post arbitrary JSON
 * onto the bus and have subscribers try to interpret it.
 */
const PublishBodySchema = z.object({
  channel: z.literal(DATA_CHANGES_TOPIC),
  event: z
    .object({
      eventType: z.string().min(1).max(100),
      userId: z.string().min(1).max(200),
      operation: z.string().min(1).max(50).optional(),
      entityType: z.string().min(1).max(100).optional(),
    })
    .passthrough(),
});

/** Constant-time compare of one candidate. */
function tokenEquals(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(
    new TextEncoder().encode(provided),
    new TextEncoder().encode(expected),
  );
}

/**
 * Accepted tokens, parsed from a comma-separated `SSE_PUBLISH_TOKEN`.
 *
 * More than one exists ONLY during a rotation. The token is long-lived and
 * shared between two projects, and the two sides restart at different times:
 * the API picks up a new secret version when it is deployed, while a Cloud Run
 * Job reads its secrets at EXECUTION start, so jobs move to a new value on
 * their next scheduled run with no deploy at all. Accepting the outgoing value
 * alongside the incoming one is what removes the window where a job that has
 * not run yet is rejected. See the rotation runbook in cloud-scheduler.md.
 */
export function parseAcceptedTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

/**
 * True when the header matches ANY accepted token.
 *
 * Every candidate is compared, with no early exit, so the response time does
 * not reveal WHICH token matched or how far down the list it sat.
 */
function tokenMatches(
  provided: string | undefined,
  accepted: string[],
): boolean {
  if (!provided) return false;
  let matched = false;
  for (const candidate of accepted) {
    if (tokenEquals(provided, candidate)) matched = true;
  }
  return matched;
}

/**
 * POST /internal/sse-publish
 * Publish one event on the SSE bus for a caller that cannot reach Redis.
 */
internalRoutes.post('/sse-publish', async (c) => {
  const accepted = parseAcceptedTokens(process.env.SSE_PUBLISH_TOKEN);
  if (accepted.length === 0) {
    // Fail closed. An unset (or all-whitespace) token must never mean "no
    // auth required".
    console.error('[Internal] SSE_PUBLISH_TOKEN not configured');
    return c.json({ error: 'Server misconfiguration' }, 500);
  }

  if (!tokenMatches(c.req.header('X-Sse-Publish-Auth'), accepted)) {
    console.warn('[Internal] Unauthorized sse-publish attempt');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const raw = await c.req.text();
  if (raw.length > MAX_EVENT_BYTES) {
    return c.json({ error: 'Event too large' }, 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  const result = PublishBodySchema.safeParse(parsed);
  if (!result.success) {
    // No echo of the body: it is attacker-controlled and may carry a payload
    // we do not want in the logs.
    return c.json({ error: 'Invalid event' }, 400);
  }

  try {
    await redisService.publish(
      result.data.channel,
      result.data.event as unknown as DataChangeEvent,
    );
    return c.json({ success: true });
  } catch (error) {
    console.error('[Internal] Failed to publish event:', error);
    return c.json({ error: 'Failed to publish' }, 500);
  }
});

export default internalRoutes;
