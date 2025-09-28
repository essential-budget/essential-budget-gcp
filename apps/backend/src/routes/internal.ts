/**
 * Internal Routes
 *
 * These routes are only accessible from within the Google Cloud infrastructure
 * (e.g., Pub/Sub push subscriptions, Cloud Scheduler, etc.)
 */

import { Hono } from 'hono';
import { sseManager } from '../services/sse-manager';
import { pubsubService } from '../services/pubsub';
import type { DataChangeEvent } from '../types/events';
import type { Item } from '@my-eb-app/shared/types/budget-tracker';
import type { Subscription } from '../repositories/subscription.repository';

const app = new Hono();

/**
 * Middleware to verify Pub/Sub push token
 *
 * In production, Pub/Sub will include a token that we can verify
 * to ensure the request is legitimate.
 */
async function verifyPubSubToken(c: { req: { query: (key: string) => string | undefined; header: (key: string) => string | undefined }; json: (data: unknown, status?: number) => Response }, next: () => Promise<void>) {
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
      userId: eventWithMetadata.event.userId,
      operation: eventWithMetadata.event.operation,
      entityId: ('entityId' in eventWithMetadata.event ? (eventWithMetadata.event as { entityId: string }).entityId : undefined),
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
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

/**
 * Test endpoint to trigger Pub/Sub events (development only)
 */
app.post('/test/publish-event', async (c) => {
  if (process.env.NODE_ENV !== 'development') {
    return c.json({ error: 'Not available in production' }, 403);
  }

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
          sch: [],
        } as Item,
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
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

/**
 * Test endpoint to broadcast directly to SSE (development only)
 */
app.post('/test/broadcast', async (c) => {
  if (process.env.NODE_ENV !== 'development') {
    return c.json({ error: 'Not available in production' }, 403);
  }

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
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

/**
 * Get connection statistics (development/monitoring)
 */
app.get('/stats/connections', (c) => {
  const stats = sseManager.getStats();

  return c.json({
    totalConnections: stats.totalConnections,
    uniqueUsers: stats.uniqueUsers,
    connectionsByUser: Array.from(stats.connectionsByUser.entries()).map(([userId, count]) => ({
      userId,
      connections: count,
    })),
    timestamp: new Date().toISOString(),
  });
});

export default app;