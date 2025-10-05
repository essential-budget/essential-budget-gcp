/**
 * Internal Routes
 *
 * These routes are only accessible from within the Google Cloud infrastructure
 * (e.g., Pub/Sub push subscriptions, Cloud Scheduler, etc.)
 *
 * ## PRODUCTION-CRITICAL ENDPOINTS
 *
 * ### POST /internal/pubsub/data-changes
 * **⚠️ PRODUCTION CRITICAL - DO NOT REMOVE**
 *
 * This endpoint is the core of the real-time event system. Google Cloud Pub/Sub
 * pushes ALL data change events to this endpoint, which then broadcasts them to
 * connected SSE clients across all backend instances.
 *
 * Event Flow:
 * 1. User updates data → API writes to PostgreSQL
 * 2. API publishes event to Pub/Sub topic
 * 3. Pub/Sub PUSHES event to this endpoint
 * 4. This endpoint broadcasts to SSE clients
 * 5. Connected clients receive real-time updates
 *
 * Without this endpoint:
 * - ❌ No real-time SSE updates for clients
 * - ❌ No event distribution across backend instances
 * - ❌ Horizontal scaling breaks (events from Instance A don't reach clients on Instance B)
 *
 * Configuration:
 * - Pub/Sub subscription: data-changes-sub
 * - Authentication: Cloud IAM service account (automatic in Cloud Run)
 * - See: apps/backend/docs/PUBSUB_SETUP.md
 *
 * ## DEVELOPMENT-ONLY ENDPOINTS
 *
 * ### POST /internal/test/publish-event (NODE_ENV=development only)
 * Manually trigger test events through the Pub/Sub system for development testing.
 * Supports event types: budget, item, item-event, subscription
 * Used by: manual testing, test-scaling.sh
 *
 * ### POST /internal/test/broadcast (NODE_ENV=development only)
 * Directly broadcast test events to SSE clients, bypassing Pub/Sub.
 * Used for: testing SSE delivery without database/Pub/Sub setup
 *
 * ## MONITORING ENDPOINTS
 *
 * ### GET /internal/health
 * Health check for infrastructure monitoring and load balancers.
 * Returns: service status, SSE connection counts, environment info
 *
 * ### GET /internal/stats/connections
 * SSE connection statistics for monitoring and debugging.
 * Returns: total connections, unique users, connections per user
 */

import { Hono } from 'hono';
import { sseManager } from '../services/sse-manager';
import { pubsubService } from '../services/pubsub';

// Uncomment these imports when enabling test endpoints
import { ContentCollectorService } from '../services/market-intelligence/content-collector';
import { MarketIntelligenceRepository } from '../repositories/admin-market-intelligence.repository';
// import type { DataChangeEvent } from '../types/events';
// import type {
//   ItemTopic,
//   ItemEventChange,
// } from '@my-eb-app/shared/types/budget-tracker';
// import type { Subscription } from '../repositories/subscription.repository';

const app = new Hono();

/**
 * Middleware to verify Pub/Sub push token
 *
 * In production, Pub/Sub will include a token that we can verify
 * to ensure the request is legitimate.
 */
async function verifyPubSubToken(
  c: {
    req: {
      query: (key: string) => string | undefined;
      header: (key: string) => string | undefined;
    };
    json: (data: unknown, status?: number) => Response;
  },
  next: () => Promise<void>,
) {
  // Check if we're in development mode (skip verification)
  if (process.env.NODE_ENV === 'development') {
    return next();
  }

  // Get the token from the request
  const token = c.req.query('token') || c.req.header('x-pubsub-token');
  const expectedToken = process.env.PUBSUB_PUSH_TOKEN;

  // In production with Cloud Run, we can also verify the service account
  // that Pub/Sub is using via IAM, which is more secure than tokens
  const isCloudRun = process.env.K_SERVICE !== undefined;

  if (isCloudRun) {
    // Cloud Run automatically validates the service account
    // via IAM when Pub/Sub is configured with the right service account
    return next();
  }

  // For other deployments, verify the token
  if (!expectedToken || token !== expectedToken) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  return next();
}

/**
 * Health check endpoint for internal services
 */
app.get('/health', (c) => {
  const stats = sseManager.getStats();

  return c.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    connections: stats.totalConnections,
    uniqueUsers: stats.uniqueUsers,
    environment: process.env.NODE_ENV || 'production',
  });
});

/**
 * Pub/Sub push endpoint for data change events
 *
 * This endpoint receives push messages from Google Cloud Pub/Sub
 * and broadcasts them to connected SSE clients.
 */
app.post('/pubsub/data-changes', verifyPubSubToken, async (c) => {
  try {
    // Parse the Pub/Sub message
    const body = await c.req.json();

    // Pub/Sub sends messages in this format:
    // {
    //   message: {
    //     data: "base64-encoded-string",
    //     messageId: "xxx",
    //     publishTime: "2024-01-01T00:00:00Z",
    //     attributes: {}
    //   },
    //   subscription: "projects/xxx/subscriptions/xxx"
    // }

    if (!body.message) {
      return c.json({ error: 'Invalid message format' }, 400);
    }

    // Parse the event from the message
    const eventWithMetadata = pubsubService.parseMessage(body);

    if (!eventWithMetadata) {
      console.error('Failed to parse Pub/Sub message:', body);
      return c.json({ error: 'Failed to parse message' }, 400);
    }

    // Log the event for debugging
    console.log(`Received ${eventWithMetadata.event.eventType} event:`, {
      eventId: eventWithMetadata.metadata.eventId,
      eventType: eventWithMetadata.event.eventType,
      operation: eventWithMetadata.event.operation,
      userId: eventWithMetadata.event.userId,
      entityId:
        'entityId' in eventWithMetadata.event
          ? (eventWithMetadata.event as { entityId: string }).entityId
          : undefined,
      budgetId:
        'budgetId' in eventWithMetadata.event
          ? (eventWithMetadata.event as { budgetId: string }).budgetId
          : undefined,
    });

    // Broadcast to connected SSE clients
    await sseManager.handleDataChangeEvent(eventWithMetadata);

    // Acknowledge the message
    return c.json({ success: true });
  } catch (error) {
    console.error('Error processing Pub/Sub message:', error);

    // Return 500 to trigger retry
    return c.json(
      {
        error: 'Internal server error',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Test endpoint to trigger Pub/Sub events (development only)
 *
 * SECURITY NOTE: This endpoint is DISABLED by default for security.
 * Uncomment the code below only when testing on localhost.
 *
 * Usage:
 * curl -X POST http://localhost:9000/internal/test/publish-event \
 *   -H "Content-Type: application/json" \
 *   -d '{"userId":"test-user","eventType":"budget","operation":"updated"}'
 *
 * Supported eventTypes: budget, item, item-event, subscription
 */
app.post('/test/publish-event', async (c) => {
  return c.json(
    {
      error: 'Test endpoint disabled. Uncomment code in internal.ts to enable.',
    },
    403,
  );

  /* UNCOMMENT TO ENABLE FOR LOCALHOST TESTING
  if (process.env.NODE_ENV !== 'development') {
    return c.json({ error: 'Not available in production' }, 403);
  }

  // Optional: Add token-based auth for network-accessible dev environments
  // const authToken = c.req.header('X-Test-Auth-Token');
  // if (process.env.TEST_AUTH_TOKEN && authToken !== process.env.TEST_AUTH_TOKEN) {
  //   return c.json({ error: 'Unauthorized' }, 401);
  // }

  try {
    const body = await c.req.json();
    const { userId, eventType = 'budget', operation = 'updated' } = body;

    if (!userId) {
      return c.json({ error: 'userId is required' }, 400);
    }

    // Create a test event based on the event type
    let testEvent: DataChangeEvent;

    if (eventType === 'budget') {
      testEvent = {
        eventType: 'budget',
        operation,
        userId,
        entityId: `test-${eventType}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        data: {
          id: `test-${eventType}-${Date.now()}`,
          nm: `Test ${eventType}`,
          usr: userId,
          cur: 'USD',
          sort: 0,
        },
      };
    } else if (eventType === 'item') {
      testEvent = {
        eventType: 'item',
        operation,
        userId,
        entityId: `test-${eventType}-${Date.now()}`,
        budgetId: 'test-budget-123',
        timestamp: new Date().toISOString(),
        data: {
          id: `test-${eventType}-${Date.now()}`,
          nm: `Test ${eventType}`,
          bgt: 'test-budget-123',
          cat: 'test-category-123',
          act: 'test-account-123',
          auto: false,
          sort: 0,
          sch: [
            {
              amt: 100,
              rep: true,
              weekly: false,
              evy: 1,
              dts: [1],
              beg: new Date(),
            },
          ],
        } as ItemTopic,
      };
    } else if (eventType === 'item-event') {
      testEvent = {
        eventType: 'item-event',
        operation,
        userId,
        entityId: `test-${eventType}-${Date.now()}`,
        budgetId: 'test-budget-123',
        itemId: 'test-item-123',
        timestamp: new Date().toISOString(),
        data: {
          id: `test-${eventType}-${Date.now()}`,
          budgetId: 'test-budget-123',
          itemId: 'test-item-123',
          pos: 0,
          nm: 'Modified Item Event',
          amt: 150,
          sts: 'P',
          payOn: new Date(),
          pdOn: new Date(),
        } as ItemEventChange,
      };
    } else {
      // Default for other types
      testEvent = {
        eventType: eventType as 'subscription',
        operation,
        userId,
        entityId: `test-${eventType}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        data: {
          id: `test-${eventType}-${Date.now()}`,
          userId,
          stripeCustomerId: 'cus_test123',
          stripeSubscriptionId: 'sub_test123',
          status: 'active',
          priceId: 'price_test123',
          tier: 'premium',
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          cancelAtPeriodEnd: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as Subscription,
      };
    }

    // Publish to Pub/Sub
    const messageId = await pubsubService.publishEvent(testEvent);

    return c.json({
      success: true,
      messageId,
      event: testEvent,
    });
  } catch (error) {
    console.error('Error publishing test event:', error);
    return c.json(
      {
        error: 'Failed to publish event',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
  */
});

/**
 * Test endpoint to broadcast directly to SSE (development only)
 *
 * SECURITY NOTE: This endpoint is DISABLED by default for security.
 * Uncomment the code below only when testing on localhost.
 *
 * Usage:
 * curl -X POST http://localhost:9000/internal/test/broadcast \
 *   -H "Content-Type: application/json" \
 *   -d '{"userId":"test-user"}'
 */
app.post('/test/broadcast', async (c) => {
  return c.json(
    {
      error: 'Test endpoint disabled. Uncomment code in internal.ts to enable.',
    },
    403,
  );

  /* UNCOMMENT TO ENABLE FOR LOCALHOST TESTING
  if (process.env.NODE_ENV !== 'development') {
    return c.json({ error: 'Not available in production' }, 403);
  }

  // Optional: Add token-based auth for network-accessible dev environments
  // const authToken = c.req.header('X-Test-Auth-Token');
  // if (process.env.TEST_AUTH_TOKEN && authToken !== process.env.TEST_AUTH_TOKEN) {
  //   return c.json({ error: 'Unauthorized' }, 401);
  // }

  try {
    const body = await c.req.json();
    const { userId } = body;

    if (!userId) {
      return c.json({ error: 'userId is required' }, 400);
    }

    // Broadcast a test event directly
    await sseManager.broadcastTestEvent(userId);

    return c.json({
      success: true,
      message: `Test event broadcasted to user ${userId}`,
    });
  } catch (error) {
    console.error('Error broadcasting test event:', error);
    return c.json(
      {
        error: 'Failed to broadcast event',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
  */
});

/**
 * Get connection statistics (development/monitoring)
 */
app.get('/stats/connections', (c) => {
  const stats = sseManager.getStats();

  return c.json({
    totalConnections: stats.totalConnections,
    uniqueUsers: stats.uniqueUsers,
    connectionsByUser: Array.from(stats.connectionsByUser.entries()).map(
      ([userId, count]) => ({
        userId,
        connections: count,
      }),
    ),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Cloud Tasks handler for market intelligence collection
 * POST /internal/tasks/market-intelligence-collect
 *
 * This endpoint is called by Cloud Tasks to perform the actual collection work
 * in the background, avoiding long-running HTTP connections.
 */
app.post('/tasks/market-intelligence-collect', async (c) => {
  try {
    const body = await c.req.json();
    // adminEmail was removed - not needed in worker endpoint, only used for logging in orchestrator
    const { runId } = body;

    if (!runId) {
      return c.json({ error: 'runId is required' }, 400);
    }

    console.log(
      `[Cloud Tasks] Starting market intelligence collection for run ${runId}`,
    );

    // Create service instances
    const collector = new ContentCollectorService();
    const repository = new MarketIntelligenceRepository();

    // Perform the actual collection work
    try {
      const results = await collector.collectAll();

      // Update collection run with results
      await repository.completeCollectionRun(
        runId,
        {
          collected: results.total,
          processed: results.total,
          failed:
            results.reddit.errors.length +
            results.youtube.errors.length +
            results.blog.errors.length,
        },
        [],
      );

      console.log(`[Cloud Tasks] Collection completed for run ${runId}:`, {
        total: results.total,
        failed:
          results.reddit.errors.length +
          results.youtube.errors.length +
          results.blog.errors.length,
      });

      return c.json({ success: true, runId, results });
    } catch (error) {
      // Update collection run with error
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      await repository.updateCollectionRunError(runId, errorMessage);

      console.error(`[Cloud Tasks] Collection failed for run ${runId}:`, error);

      // Still return 200 to acknowledge task completion (don't retry)
      return c.json({ success: false, runId, error: errorMessage });
    }
  } catch (error) {
    console.error('[Cloud Tasks] Task handler error:', error);

    // Return 500 to trigger retry if parsing failed
    return c.json(
      {
        error: 'Task handler error',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Cloud Tasks handler for source-specific collection
 * POST /internal/tasks/market-intelligence-collect-source
 */
app.post('/tasks/market-intelligence-collect-source', async (c) => {
  try {
    const body = await c.req.json();
    // adminEmail was removed - not needed in worker endpoint, only used for logging in orchestrator
    const { runId, sourceId } = body;

    if (!runId || !sourceId) {
      return c.json({ error: 'runId and sourceId are required' }, 400);
    }

    console.log(
      `[Cloud Tasks] Starting source collection for run ${runId}, source ${sourceId}`,
    );

    // Create service instances
    const collector = new ContentCollectorService();
    const repository = new MarketIntelligenceRepository();

    // Get source details
    const sources = await repository.getSources();
    const source = sources.find((s) => s.id === sourceId);
    if (!source) {
      await repository.updateCollectionRunError(
        runId,
        `Source ${sourceId} not found`,
      );
      return c.json({ error: 'Source not found' }, 404);
    }

    // Perform collection for specific source
    try {
      const results = await collector.collectFromSource(source);

      // Update collection run with results
      await repository.completeCollectionRun(
        runId,
        {
          collected: results.count,
          processed: results.count,
          failed: results.errors?.length || 0,
        },
        [],
      );

      console.log(
        `[Cloud Tasks] Source collection completed for run ${runId}:`,
        {
          collected: results.count,
          failed: results.errors?.length || 0,
        },
      );

      return c.json({ success: true, runId, sourceId, results });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      await repository.updateCollectionRunError(runId, errorMessage);

      console.error(
        `[Cloud Tasks] Source collection failed for run ${runId}:`,
        error,
      );

      return c.json({ success: false, runId, sourceId, error: errorMessage });
    }
  } catch (error) {
    console.error('[Cloud Tasks] Source task handler error:', error);

    return c.json(
      {
        error: 'Task handler error',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default app;
