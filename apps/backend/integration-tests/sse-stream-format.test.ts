/**
 * SSE stream-format parity check
 *
 * Validates that /api/sse/stream returns a properly framed SSE response under
 * both HTTP/1.1 and HTTP/2 (h2c). The HTTP/2 case specifically targets
 * honojs/hono#4041 — Hono's streamSSE helper sets Transfer-Encoding: chunked,
 * which HTTP/2 forbids and node:http2 rejects, breaking the stream silently.
 *
 * This test goes through nginx (TEST_BASE_URL) for the HTTP/1 baseline case.
 * In USE_HTTP2=1 dual-listener mode, it verifies HTTP/1.1 direct-to-backend
 * health for Cloud Run probe parity and h2c direct-to-backend SSE.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { connect } from 'node:http2';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  setUsernameForTestUser,
  TEST_BASE_URL,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

const isHttp2Mode = process.env.USE_HTTP2 === '1';

/**
 * In HTTP/2 mode, ensure the PG user exists by hitting /api/users/login
 * directly via h2c — open-source nginx can't speak h2c upstream, so the normal
 * fetch path through TEST_BASE_URL fails with Malformed_HTTP_Response.
 */
async function ensurePgUserViaH2c(user: TestUser): Promise<void> {
  const session = connect('http://localhost:9000');
  try {
    const req = session.request({
      ':method': 'POST',
      ':path': '/api/users/login',
      authorization: `Bearer ${user.token}`,
      'content-type': 'application/json',
      'x-client-region': 'US',
      'content-length': '2',
    });
    req.write('{}');
    req.end();
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('login h2c timeout')), 5000);
      req.once('response', () => {
        clearTimeout(t);
        req.on('data', () => {});
        req.once('end', () => resolve());
      });
      req.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
  } finally {
    session.close();
  }
}

describe('SSE stream format', () => {
  let user: TestUser;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    user = await createTestUser({ displayName: 'SSE Format Test' });
    if (isHttp2Mode) {
      await ensurePgUserViaH2c(user);
    } else {
      await setUsernameForTestUser(user);
    }
  });

  afterAll(async () => {
    await cleanupTestUsers([user]);
    await db.close();
  });

  it('returns text/event-stream content-type and 200 (HTTP/1.1 path)', async () => {
    if (isHttp2Mode) {
      // In http2 mode, fetch() to nginx may fail because nginx may not be able
      // to speak h2c upstream. The HTTP/2 direct-connect case is covered below.
      return;
    }

    const controller = new AbortController();
    try {
      const res = await fetch(`${TEST_BASE_URL}/api/sse/stream`, {
        headers: {
          Authorization: `Bearer ${user.token}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');

      // Read a small slice to confirm the body actually streams
      const reader = res.body!.getReader();
      const { value } = await Promise.race([
        reader.read(),
        new Promise<{ value: undefined }>((resolve) =>
          setTimeout(() => resolve({ value: undefined }), 1500),
        ),
      ]);

      // Either we got an event chunk, or we got nothing yet — both prove the
      // response is open (no immediate close, no protocol error).
      if (value) {
        const text = new TextDecoder().decode(value);
        // SSE framing: lines start with `event:` or `data:` or are empty
        // Heartbeat events look like `event: heartbeat\ndata: \n\n`
        expect(text).toMatch(/event:|data:|^\s*$/);
      }
    } finally {
      controller.abort();
    }
  }, 10000);

  it('accepts HTTP/1.1 health checks in dual-listener mode', async () => {
    if (!isHttp2Mode) {
      return;
    }

    const res = await fetch('http://localhost:9000/api/health');
    expect(res.status).toBe(200);
  }, 10000);

  it('returns valid h2c SSE stream without rejecting Transfer-Encoding (HTTP/2 path)', async () => {
    if (!isHttp2Mode) {
      // Run only when backend is configured for h2c
      return;
    }

    const session = connect('http://localhost:9000');
    const errors: Error[] = [];
    session.on('error', (e) => errors.push(e));

    const req = session.request({
      ':method': 'GET',
      ':path': '/api/sse/stream',
      authorization: `Bearer ${user.token}`,
      accept: 'text/event-stream',
    });

    const headers = await new Promise<
      Record<string, string | string[] | undefined>
    >((resolve, reject) => {
      const t = setTimeout(
        () =>
          reject(new Error('Timed out waiting for h2c SSE response headers')),
        5000,
      );
      req.once('response', (h) => {
        clearTimeout(t);
        resolve(h);
      });
      req.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    });

    expect(Number(headers[':status'])).toBe(200);
    const ct = headers['content-type'];
    const ctStr = Array.isArray(ct) ? ct.join(',') : ct;
    expect(ctStr).toContain('text/event-stream');

    // HTTP/2 forbids Transfer-Encoding: chunked. node:http2 rejects responses
    // that try to set it (honojs/hono#4041). If Hono's streamSSE was setting
    // chunked, headers['transfer-encoding'] would be 'chunked' (or the response
    // would never arrive at all). Assert it is absent.
    expect(headers['transfer-encoding']).toBeUndefined();

    // Read at least one chunk to prove the stream isn't aborted post-headers
    const dataPromise = new Promise<Buffer | null>((resolve) => {
      let buf: Buffer | null = null;
      req.on('data', (chunk: Buffer) => {
        if (!buf) buf = chunk;
      });
      setTimeout(() => resolve(buf), 1500);
    });
    const firstChunk = await dataPromise;

    // Either we got an event/heartbeat chunk, or none yet. Either is fine — we
    // only need to prove no protocol error tore the stream down.
    if (firstChunk) {
      const text = firstChunk.toString('utf-8');
      expect(text).toMatch(/event:|data:|:|^\s*$/);
    }

    expect(errors.length).toBe(0);

    req.close();
    session.close();
  }, 10000);
});
