import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { authMiddleware } from '../middleware/auth';
import { sseManager } from '../services/sse-manager';
import { getCorrelationId } from '../middleware/correlationId';
import { TraceLogger } from '../utils/logger';
import type { DecodedIdToken } from 'firebase-admin/auth';

const sseApp = new Hono<{ Variables: { user: DecodedIdToken; correlationId?: string } }>();

// Apply standard auth middleware (uses Authorization header)
// Using @microsoft/fetch-event-source allows us to send custom headers
sseApp.use('*', authMiddleware);

/**
 * Main SSE endpoint for all real-time updates
 *
 * This single endpoint handles all events.
 * Events are filtered on the server side based on user permissions (via userId and sharedUserIds).
 */
sseApp.get('/events', async (c) => {
  // Redis subscription happens automatically in SSE manager constructor

  const user = c.get('user');
  const userId = user!.uid;
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'sse.events');

  return streamSSE(c, async (stream) => {
    // Register this connection with the SSE manager
    const connectionId = sseManager.addConnection(userId, stream);

    // Log connection with correlation ID
    logger.info('SSE connection established', { userId, connectionId });

    // Register cleanup callback using Hono's native API
    // This is called reliably when the client disconnects (closes tab, network failure, etc.)
    stream.onAbort(() => {
      sseManager.removeConnection(connectionId);
      logger.info('SSE connection closed (client abort)', { userId, connectionId });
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
      logger.warn('SSE stream error', { userId, connectionId, error });
    } finally {
      // Defensive cleanup - removeConnection is idempotent so double-calling is safe
      sseManager.removeConnection(connectionId);
      logger.info('SSE connection closed (finally)', { userId, connectionId });
    }
  });
});

/**
 * Legacy budget-specific endpoint (for backward compatibility)
 * @deprecated Use /events instead
 */
sseApp.get('/budgets/:budgetId', async (c) => {
  // Redirect to the main events endpoint
  // The frontend should migrate to using /events
  return c.redirect('/api/sse/events', 301);
});

/**
 * Legacy budgets list endpoint (for backward compatibility)
 * @deprecated Use /events instead
 */
sseApp.get('/budgets', async (c) => {
  // Redirect to the main events endpoint
  return c.redirect('/api/sse/events', 301);
});

export default sseApp;