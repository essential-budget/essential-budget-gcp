/**
 * Internal Routes
 *
 * These routes are only accessible from within the Google Cloud infrastructure.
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
 *
 * ## DEVELOPMENT-ONLY ENDPOINTS
 *
 * ### POST /internal/test/broadcast (NODE_ENV=development only)
 * Directly broadcast test events to SSE clients for testing.
 * Used for: testing SSE delivery without database setup
 *
 * ## MIGRATION NOTES
 *
 * The POST /internal/pubsub/data-changes endpoint has been REMOVED as part
 * of the migration from Google Pub/Sub to Redis Pub/Sub for SSE broadcasting.
 *
 * New event flow (Redis-based):
 * 1. User updates data → API writes to PostgreSQL
 * 2. API publishes event to Redis channel
 * 3. Redis broadcasts to ALL Cloud Run instances
 * 4. Each instance sends to its connected SSE clients
 * 5. Connected clients receive real-time updates
 *
 * See: apps/backend/docs/REDIS_SSE_STRATEGY.md
 */

import { Hono } from 'hono';
import { sseManager } from '../services/sse-manager';
// import type { DataChangeEvent } from '../types/events';
// import type {
//   ItemTopic,
//   ItemEventChange,
// } from '@my-eb-app/shared/types/budget-tracker';
// import type { Subscription } from '../repositories/subscription.repository';

const app = new Hono();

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

    // NOTE: Pub/Sub has been removed. Use Redis for event publishing instead.
    // See apps/backend/docs/REDIS_SSE_STRATEGY.md for details.

    return c.json({
      success: true,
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

export default app;
