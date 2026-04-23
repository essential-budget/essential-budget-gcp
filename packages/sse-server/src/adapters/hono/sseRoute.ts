/**
 * Hono SSE Route Factory
 *
 * Creates a Hono route handler for SSE streaming.
 * App provides user ID extraction via getUserId callback.
 */

import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { SSEConnectionManager } from '../../core/SSEConnectionManager.js';
import type { Context } from 'hono';

export interface SSERouteConfig {
  /** Extract user ID from Hono context (app-specific auth) */
  getUserId: (c: Context) => string;
}

export function createSSEStreamRoute(
  sseManager: SSEConnectionManager,
  config: SSERouteConfig,
) {
  const app = new Hono();

  app.get('/stream', async (c) => {
    const userId = config.getUserId(c);

    return streamSSE(c, async (stream) => {
      const connectionId = sseManager.addConnection(userId, {
        writeSSE: (data) => stream.writeSSE(data),
        onAbort: (callback) => stream.onAbort(callback),
        close: () => stream.close(),
      });

      stream.onAbort(() => {
        sseManager.removeConnection(connectionId);
      });

      try {
        await new Promise(() => {
          // Keep connection open until abort
        });
      } catch {
        // Handle stream errors
      } finally {
        sseManager.removeConnection(connectionId);
      }
    });
  });

  return app;
}
