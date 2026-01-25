import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { authMiddleware } from '../middleware/auth';
import { sseManager } from '../services/sse-manager';
import { redisService } from '../services/redis';
import { sql } from '../db/config';
import { getCorrelationId } from '../middleware/correlationId';
import { TraceLogger } from '../utils/logger';
import { areValidUuids } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';

const sseApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; correlationId?: string } }>();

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

  return streamSSE(c, async (stream) => {
    // Register this connection with the SSE manager
    const connectionId = sseManager.addConnection(userId, stream);

    // Log connection with correlation ID
    logger.info('[SSE] Connection established', { userId, connectionId });

    // Register cleanup callback using Hono's native API
    // This is called reliably when the client disconnects (closes tab, network failure, etc.)
    stream.onAbort(() => {
      sseManager.removeConnection(connectionId);
      logger.info('[SSE] Connection closed (client abort)', { userId, connectionId });
    });

    try {
      // Keep the connection open indefinitely
      // The stream will be closed when:
      // 1. Client disconnects (triggers onAbort)
      // 2. Server calls stream.close()
      // 3. Server shuts down
      await new Promise(() => {
        // This promise intentionally never resolves
        // Connection stays open until abort
      });
    } catch (error) {
      // Handle any unexpected errors during streaming
      logger.warn('[SSE] Stream error', { userId, connectionId, error });
    } finally {
      // Defensive cleanup - removeConnection is idempotent so double-calling is safe
      sseManager.removeConnection(connectionId);
      logger.info('[SSE] Connection closed (finally)', { userId, connectionId });
    }
  });
});

/**
 * ACK endpoint for event acknowledgment
 *
 * Clients call this to acknowledge receipt of events.
 * ACKed events are removed from Redis pending storage.
 * Events not ACKed will be replayed on reconnection.
 */
sseApp.post('/ack', async (c) => {
  const pgUserId = c.get('pgUserId')!;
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

    // Look up firebaseUid from pgUserId (pending events are stored by firebaseUid)
    const [user] = await sql`
      SELECT firebase_uid FROM users WHERE id = ${pgUserId}::uuid
    `;

    if (!user?.firebase_uid) {
      logger.warn('[SSE] User not found for ACK', { pgUserId });
      return c.json({ error: 'User not found' }, 404);
    }

    await redisService.ackEvents(user.firebase_uid, eventIds);
    logger.info('[SSE] Events acknowledged', { count: eventIds.length, firebaseUid: user.firebase_uid });

    return c.json({ acknowledged: eventIds.length });
  } catch (error) {
    logger.error('[SSE] Failed to acknowledge events', { error });
    return c.json({ error: 'Failed to acknowledge events' }, 500);
  }
});

export default sseApp;