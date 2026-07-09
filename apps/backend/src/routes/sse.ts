import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { sseManager } from '../services/sse-manager';
import { redisService } from '../services/redis';
import { getCorrelationId } from '../middleware/correlationId';
import { TraceLogger } from '../utils/logger';
import { areValidUuids } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getCorsHeaders, parseAllowedOrigins } from '../middleware/cors';
import { createSseResponseWriter } from './sse-writer';

const sseApp = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string; correlationId?: string };
}>();

// Apply standard auth middleware (uses Authorization header)
// Using @microsoft/fetch-event-source allows us to send custom headers
sseApp.use('*', authMiddleware);

/**
 * Main SSE endpoint for all real-time updates
 *
 * This single endpoint handles all events.
 * Events are filtered on the server side based on user permissions (via userId and sharedUserIds).
 */
sseApp.get('/stream', async (c) => {
  // Redis subscription happens automatically in SSE manager constructor

  const user = c.get('user');
  const userId = user!.uid;
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'sse.events');
  const { response, writer } = createSseResponseWriter(c.req.raw.signal);
  const corsHeaders = getCorsHeaders(
    c.req.header('origin'),
    parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
  );

  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      response.headers.set(name, value);
    }
  }

  void (async () => {
    const connectionId = sseManager.addConnection(userId, writer);
    const openedAt = Date.now();
    logger.info('[SSE] Connection established', {
      userId,
      connectionId,
      activeConnections: sseManager.getStats().totalConnections,
    });

    // Resolving on abort lets this handler return so the stream closes and
    // Cloud Run can release the concurrency slot promptly.
    await new Promise<void>((resolve) => {
      writer.onAbort(() => {
        const durationMs = Date.now() - openedAt;
        sseManager.removeConnection(connectionId);
        logger.info('[SSE] Connection closed (client abort)', {
          userId,
          connectionId,
          durationMs,
          activeConnections: sseManager.getStats().totalConnections,
        });
        resolve();
      });
    });

    // Reaching this line proves the handler returned; Hono will now close
    // the stream and release the Cloud Run concurrency slot. If a future
    // change regresses the slot-leak fix, this log line stops appearing
    // immediately after "client abort" entries.
    logger.info('[SSE] Handler returned, stream closing', {
      userId,
      connectionId,
    });
  })().catch((error) => {
    logger.error('[SSE] Stream handler failed', { error });
  });

  return response;
});

/**
 * ACK endpoint for event acknowledgment
 *
 * Clients call this to acknowledge receipt of events.
 * ACKed events are removed from Redis pending storage.
 * Events not ACKed will be replayed on reconnection.
 */
sseApp.post('/ack', async (c) => {
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'sse.ack');

  try {
    const body = await c.req.json<{ eventIds: string[] }>();
    const { eventIds } = body;

    if (!Array.isArray(eventIds) || eventIds.length === 0) {
      return c.json({ error: 'eventIds required' }, 400);
    }

    // Limit array size to prevent large Redis DEL operations
    if (eventIds.length > 100) {
      return c.json({ error: 'Too many eventIds (max 100)' }, 400);
    }

    // Validate UUID format to prevent malformed Redis keys
    if (!areValidUuids(eventIds)) {
      return c.json({ error: 'Invalid eventId format' }, 400);
    }

    // Pending events are keyed by firebaseUid, which the verified token
    // already carries (the stream route keys connections with it the same
    // way); the previous DB lookup here was one query per ACK batch (S-L1).
    const firebaseUid = c.get('user')!.uid;

    await redisService.ackEvents(firebaseUid, eventIds);
    logger.info('[SSE] Events acknowledged', {
      count: eventIds.length,
      firebaseUid,
    });

    return c.json({ acknowledged: eventIds.length });
  } catch (error) {
    logger.error('[SSE] Failed to acknowledge events', { error });
    return c.json({ error: 'Failed to acknowledge events' }, 500);
  }
});

export default sseApp;
