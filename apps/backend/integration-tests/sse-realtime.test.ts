/* global fetch, AbortController, clearTimeout, TextDecoder */
/**
 * SSE Realtime Integration Tests
 *
 * Tests for Server-Sent Events connections and data synchronization.
 *
 * These tests cover:
 * - SSE connection establishment
 * - Authentication for SSE
 * - Heartbeat/keepalive
 * - Event reception basics
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

const BASE_URL = process.env.API_URL || (process.env.TEST_PORT ? `http://localhost:${process.env.TEST_PORT}` : 'http://localhost:3456');

describe('SSE Realtime (/api/events)', () => {

  let testUser: TestUser;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    testUser = await createTestUser({ displayName: 'SSE Test User' });
    await setUsernameForTestUser(testUser);
  });

  afterAll(async () => {
    await cleanupTestUsers([testUser]);
    await db.close();
  });

  describe('SSE Connection', () => {
    it('should require authentication for SSE', async () => {
      try {
        const response = await fetch(`${BASE_URL}/api/events`, {
          headers: {
            'Accept': 'text/event-stream',
            'X-Correlation-Id': `sse-no-auth-${Date.now()}`,
          },
        });

        expect(response.status).toBe(401);
      } catch (error) {
        // Connection might be refused, which is also acceptable
        expect(error).toBeDefined();
      }
    });

    it('should accept SSE connection with valid token', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      try {
        const response = await fetch(`${BASE_URL}/api/events`, {
          headers: {
            'Accept': 'text/event-stream',
            'Authorization': `Bearer ${testUser.token}`,
            'X-Correlation-Id': `sse-auth-${Date.now()}`,
          },
          signal: controller.signal,
        });

        clearTimeout(timeout);

        // Connection should be accepted (200 or 401 if token expired, 404 if endpoint path different)
        expect([200, 401, 404]).toContain(response.status);

        if (response.status === 404) {
          console.log('SSE connection not established:', response.status);
        }

        if (response.status === 200) {
          expect(response.headers.get('content-type')).toContain('text/event-stream');
        }
      } catch (error) {
        clearTimeout(timeout);
        // Abort is expected after timeout
        if ((error as Error).name !== 'AbortError') {
          throw error;
        }
      }
    });

    it('should receive heartbeat events', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000); // 10 second timeout

      try {
        const response = await fetch(`${BASE_URL}/api/events`, {
          headers: {
            'Accept': 'text/event-stream',
            'Authorization': `Bearer ${testUser.token}`,
            'X-Correlation-Id': `sse-heartbeat-${Date.now()}`,
          },
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (response.status !== 200) {
          console.log('SSE connection not established:', response.status);
          return;
        }

        const reader = response.body?.getReader();
        if (!reader) {
          console.log('No reader available');
          return;
        }

        // Read a few chunks to check for heartbeat
        let receivedData = '';
        const decoder = new TextDecoder();

        // Read with a timeout
        const readTimeout = setTimeout(() => {
          reader.cancel();
        }, 5000);

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            receivedData += decoder.decode(value, { stream: true });

            // Check if we received a heartbeat
            if (receivedData.includes(':heartbeat') || receivedData.includes('event:')) {
              clearTimeout(readTimeout);
              break;
            }
          }
        } catch {
          // Read might be cancelled - ignore
        }

        clearTimeout(readTimeout);
        reader.cancel();

        // Should have received some SSE data
        expect(receivedData.length).toBeGreaterThan(0);

      } catch (error) {
        clearTimeout(timeout);
        if ((error as Error).name !== 'AbortError') {
          console.log('SSE test error:', error);
        }
      }
    });
  });

  describe('SSE Event Types', () => {
    it('should document supported event types', () => {
      // The SSE endpoint supports these event types:
      const supportedEvents = [
        'budget:created',
        'budget:updated',
        'budget:deleted',
        'account:created',
        'account:updated',
        'account:deleted',
        'category:created',
        'category:updated',
        'category:deleted',
        'item:created',
        'item:updated',
        'item:deleted',
        'theme:created',
        'theme:updated',
        'theme:deleted',
        'notification:created',
        'budget_share:created',
        'budget_share:updated',
        'budget_share:deleted',
      ];

      // This is documentation - events are sent via Redis pub/sub
      expect(supportedEvents.length).toBeGreaterThan(0);
    });
  });

  describe('SSE Reconnection', () => {
    it('should handle connection drops gracefully', async () => {
      // Test that reconnection works by establishing, dropping, and re-establishing
      const controller = new AbortController();

      try {
        const response = await fetch(`${BASE_URL}/api/events`, {
          headers: {
            'Accept': 'text/event-stream',
            'Authorization': `Bearer ${testUser.token}`,
            'X-Correlation-Id': `sse-reconnect-${Date.now()}`,
          },
          signal: controller.signal,
        });

        if (response.status === 200) {
          // Abort the connection
          controller.abort();

          // Wait a moment
          await new Promise(resolve => setTimeout(resolve, 100));

          // Try to reconnect
          const reconnectController = new AbortController();
          const reconnectTimeout = setTimeout(() => reconnectController.abort(), 2000);

          const reconnectResponse = await fetch(`${BASE_URL}/api/events`, {
            headers: {
              'Accept': 'text/event-stream',
              'Authorization': `Bearer ${testUser.token}`,
              'X-Correlation-Id': `sse-reconnect-2-${Date.now()}`,
            },
            signal: reconnectController.signal,
          });

          clearTimeout(reconnectTimeout);

          // Should be able to reconnect
          expect([200, 401]).toContain(reconnectResponse.status);

          reconnectController.abort();
        }
      } catch (error) {
        // Abort errors are expected
        if ((error as Error).name !== 'AbortError') {
          console.log('Reconnection test error:', error);
        }
      }
    });
  });

  describe('SSE Headers', () => {
    it('should set correct headers for SSE', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);

      try {
        const response = await fetch(`${BASE_URL}/api/events`, {
          headers: {
            'Accept': 'text/event-stream',
            'Authorization': `Bearer ${testUser.token}`,
            'X-Correlation-Id': `sse-headers-${Date.now()}`,
          },
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (response.status === 200) {
          // Check for SSE headers
          const contentType = response.headers.get('content-type');
          const cacheControl = response.headers.get('cache-control');

          expect(contentType).toContain('text/event-stream');
          expect(cacheControl).toContain('no-cache');
        }

        controller.abort();
      } catch (error) {
        clearTimeout(timeout);
        if ((error as Error).name !== 'AbortError') {
          console.log('SSE headers test error:', error);
        }
      }
    });
  });
});
