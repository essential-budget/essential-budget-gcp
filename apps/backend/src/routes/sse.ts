import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { authMiddleware } from '../middleware/auth';
import { sseManager } from '../services/sse-manager';
import { pubsubService } from '../services/pubsub';
import { getCorrelationId } from '../middleware/correlationId';
import { TraceLogger } from '../utils/trace-logger';
import type { DecodedIdToken } from 'firebase-admin/auth';

const sseApp = new Hono<{ Variables: { user: DecodedIdToken; correlationId?: string } }>();

// Apply standard auth middleware (uses Authorization header)
// Using @microsoft/fetch-event-source allows us to send custom headers
sseApp.use('*', authMiddleware);

/**
 * Track Pub/Sub initialization state
 */
let pubsubInitialized = false;
let pubsubInitializing: Promise<void> | null = null;

/**
 * Ensure Pub/Sub is initialized before handling SSE requests
 */
async function ensurePubSubInitialized(): Promise<void> {
  if (pubsubInitialized) return;

  if (!pubsubInitializing) {
    pubsubInitializing = pubsubService.initialize()
      .then(() => {
        pubsubInitialized = true;
        console.log('Pub/Sub service initialized successfully');
      })
      .catch((error) => {
        console.error('Failed to initialize Pub/Sub service:', error);
        // Don't set initialized to true so it will retry next time
        pubsubInitializing = null;
        throw error;
      });
  }

  await pubsubInitializing;
}

/**
 * Main SSE endpoint for all real-time updates
 *
 * This single endpoint replaces the multiple budget-specific endpoints.
 * Events are filtered on the server side based on user permissions.
 */
sseApp.get('/events', async (c) => {
  // Initialize Pub/Sub on first SSE connection
  try {
    await ensurePubSubInitialized();
  } catch (err) {
    console.error('Pub/Sub initialization failed, continuing without real-time updates:', err);
    // Continue anyway - SSE can work without Pub/Sub for direct updates
  }

  const user = c.get('user');
  const userId = user!.uid;
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'sse.events');

  return streamSSE(c, async (stream) => {
    // Register this connection with the SSE manager
    const connectionId = sseManager.addConnection(userId, stream);

    // Log connection with correlation ID
    logger.info('SSE connection established', { userId, connectionId });

    // Keep the connection open indefinitely
    // The SSE manager handles heartbeats and cleanup
    try {
      // Wait indefinitely (or until client disconnects)
      await new Promise((resolve) => {
        // This promise never resolves, keeping the connection open
        // The connection will be closed when the client disconnects
        const req = c.req as { raw?: { on?: (event: string, handler: () => void) => void } }; // Hono's request type doesn't expose the raw request
        if (req.raw && req.raw.on) {
          req.raw.on('close', () => {
            resolve(undefined);
          });
        } else {
          // Fallback: just keep the connection open
          // The SSE manager will handle cleanup via heartbeat
        }
      });
    } finally {
      // Clean up the connection when it closes
      sseManager.removeConnection(connectionId);
      logger.info('SSE connection closed', { userId, connectionId });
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