/**
 * Hono ACK Route Factory
 *
 * Creates a Hono route handler for event acknowledgment.
 * App provides user ID extraction and optional validation.
 */

import { Hono } from 'hono';
import type { EventBus } from '../../types.js';
import type { Context } from 'hono';

export interface AckRouteConfig {
  /** Extract user ID from Hono context for ACK (this should be the SSE routing user ID) */
  getUserId: (c: Context) => string | Promise<string>;
  /** Optional: validate event IDs format (default: allow any strings) */
  validateEventIds?: (ids: string[]) => boolean;
  /** Maximum number of event IDs per ACK request (default: 100) */
  maxEventIds?: number;
}

export function createAckRoute(
  eventBus: EventBus,
  config: AckRouteConfig,
) {
  const app = new Hono();

  app.post('/ack', async (c) => {
    try {
      const body = await c.req.json<{ eventIds: string[] }>();
      const { eventIds } = body;

      if (!Array.isArray(eventIds) || eventIds.length === 0) {
        return c.json({ error: 'eventIds required' }, 400);
      }

      const maxIds = config.maxEventIds ?? 100;
      if (eventIds.length > maxIds) {
        return c.json({ error: `Too many eventIds (max ${maxIds})` }, 400);
      }

      if (config.validateEventIds && !config.validateEventIds(eventIds)) {
        return c.json({ error: 'Invalid eventId format' }, 400);
      }

      const userId = await config.getUserId(c);
      if (!userId) {
        return c.json({ error: 'User not found' }, 404);
      }

      await eventBus.ackEvents(userId, eventIds);

      return c.json({ acknowledged: eventIds.length });
    } catch (error) {
      console.error('[SSE] Failed to acknowledge events:', error);
      return c.json({ error: 'Failed to acknowledge events' }, 500);
    }
  });

  return app;
}
