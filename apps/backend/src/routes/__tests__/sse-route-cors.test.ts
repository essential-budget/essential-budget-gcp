import { afterAll, describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';
import { getCorsHeaders, parseAllowedOrigins } from '../../middleware/cors';

const originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
process.env.ALLOWED_ORIGINS = 'https://my.eb.app,https://preview.eb.app';

afterAll(() => {
  if (originalAllowedOrigins === undefined) {
    delete process.env.ALLOWED_ORIGINS;
    return;
  }

  process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
});

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (
    c: { set: (key: string, value: unknown) => void },
    next: () => Promise<void>,
  ) => {
    c.set('user', { uid: 'firebase-user-1' });
    c.set('pgUserId', '00000000-0000-0000-0000-000000000001');
    await next();
  },
}));

const addConnection = mock(() => 'connection-1');
const removeConnection = mock(() => undefined);
const getStats = mock(() => ({ totalConnections: 1 }));

mock.module('../../services/sse-manager', () => ({
  sseManager: {
    addConnection,
    removeConnection,
    getStats,
  },
}));

mock.module('../../services/redis', () => ({
  redisService: {
    ackEvents: mock(async () => undefined),
  },
}));

const { default: sseApp } = await import('../sse');

const app = new Hono();
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

app.use('*', async (c, next) => {
  const corsHeaders = getCorsHeaders(c.req.header('origin'), allowedOrigins, {
    includeMaxAge: true,
  });

  if (c.req.method === 'OPTIONS') {
    if (corsHeaders) {
      for (const [name, value] of Object.entries(corsHeaders)) {
        c.header(name, value);
      }
    }

    return c.body(null, 204);
  }

  await next();

  if (corsHeaders) {
    for (const [name, value] of Object.entries(corsHeaders)) {
      c.header(name, value);
    }
  }
});

app.route('/api/sse', sseApp);

describe('GET /api/sse/stream CORS', () => {
  it('sets CORS headers on the custom stream response', async () => {
    const response = await app.request('/api/sse/stream', {
      headers: {
        Accept: 'text/event-stream',
        Origin: 'https://my.eb.app',
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(
      'https://my.eb.app',
    );
    expect(response.headers.get('access-control-allow-credentials')).toBe(
      'true',
    );
    expect(response.headers.get('vary')).toBe('Origin');
    expect(response.headers.get('access-control-allow-headers')).toContain(
      'X-SSE-Connection-ID',
    );

    await response.body?.cancel();
  });

  it('does not allow unconfigured origins', async () => {
    const response = await app.request('/api/sse/stream', {
      headers: {
        Accept: 'text/event-stream',
        Origin: 'https://evil.example',
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();

    await response.body?.cancel();
  });

  it('allows the liveness ping connection-id header on preflight', async () => {
    const response = await app.request('/api/sse/ping', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://my.eb.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'X-SSE-Connection-ID',
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(
      'https://my.eb.app',
    );
    expect(response.headers.get('access-control-allow-headers')).toContain(
      'X-SSE-Connection-ID',
    );
  });
});
