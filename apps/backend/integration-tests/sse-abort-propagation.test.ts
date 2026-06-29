/**
 * SSE Abort Propagation (HTTP/2 viability gate)
 *
 * Background: production runs HTTP/1.1 LB → Cloud Run → Bun.serve. The LB
 * connection-pools keepalive connections, so a client TCP close never reaches
 * stream.onAbort — every SSE close ends via the 5-min heartbeat-timeout fallback.
 * docs/production-incidents/2026-04-25-investigation-summary.md confirmed this
 * empirically (4 stale connections, 0 client-abort log lines, all 4 closed via
 * heartbeat).
 *
 * The HTTP/2 migration plan's bet is that running the container with node:http2
 * (h2c) makes RST_STREAM propagate cleanly through the same LB. This test
 * validates the *backend half* of that bet: with the backend listener swapped to
 * node:http2.createServer, does Hono's stream.onAbort fire within ~10ms when an
 * h2c client disconnects?
 *
 * Connection is direct to the backend (port 9000), bypassing nginx — open-source
 * nginx does not support h2c upstream, and we are testing node:http2 + Hono in
 * isolation.
 *
 * Decision criteria (per http2-migration-plan.md):
 * - propagationDelayMs < 200ms → abort propagates → migration likely viable
 * - propagationDelayMs > 200ms (or no entry) → abort does NOT propagate →
 *   abandon HTTP/2, pivot to moving SSE off Cloud Run.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { connect } from 'node:http2';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

const isHttp2Mode = process.env.USE_HTTP2 === '1';

// Direct-to-backend port (matches BASE_PORT in test-distributed-integration.sh)
const BACKEND_DIRECT_URL = 'http://localhost:9000';

/**
 * Ensure the user exists in PostgreSQL by hitting /api/users/login directly
 * via h2c (bypassing nginx, which cannot speak h2c upstream in open-source builds).
 * Replaces setUsernameForTestUser for HTTP/2 tests where the standard fetch path
 * to nginx returns Malformed_HTTP_Response against an h2c-only backend.
 */
async function ensurePgUserViaH2c(user: TestUser): Promise<void> {
  const session = connect(BACKEND_DIRECT_URL);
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

// Hold time before client-side abort. Backend reports durationMs from openedAt
// to onAbort fire — propagation delay = durationMs - HOLD_MS.
const HOLD_MS = 500;

// Backend log paths — written by start_backend_instances() in the integration
// script. The connection may land on any of the 3 instances when behind a LB,
// but here we connect directly to backend-1 (port 9000).
async function readAllBackendLogs(): Promise<string[]> {
  const logs = await Promise.all(
    [1, 2, 3].map(async (n) => {
      try {
        return await readFile(
          join(
            process.cwd(),
            '..',
            '..',
            `scripts/testing/logs/backend-${n}.log`,
          ),
          'utf-8',
        );
      } catch {
        return '';
      }
    }),
  );
  return logs.flatMap((l) => l.split('\n').filter(Boolean));
}

describe('SSE abort propagation (HTTP/2 viability gate)', () => {
  if (!isHttp2Mode) {
    // Run-mode placeholder so the integration harness's fail-safe (which counts
    // 0-test files as failures) doesn't flag this file in HTTP/1 baseline runs.
    it('skipped (set USE_HTTP2=1 to run the gate)', () => {
      expect(isHttp2Mode).toBe(false);
    });
    return;
  }

  let user: TestUser;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    user = await createTestUser({ displayName: 'H2 Abort Test' });
    await ensurePgUserViaH2c(user);
  });

  afterAll(async () => {
    await cleanupTestUsers([user]);
    await db.close();
  });

  it('fires stream.onAbort with propagationDelayMs < 200ms when h2c client disconnects', async () => {
    const correlationId = `h2-abort-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const session = connect(BACKEND_DIRECT_URL);
    const sessionErrors: Error[] = [];
    session.on('error', (err) => sessionErrors.push(err));

    const req = session.request({
      ':method': 'GET',
      ':path': '/api/sse/stream',
      authorization: `Bearer ${user.token}`,
      'x-correlation-id': correlationId,
      accept: 'text/event-stream',
    });

    // Wait for HTTP/2 response headers (proves stream is open server-side)
    const headers = await new Promise<
      Record<string, string | string[] | undefined>
    >((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Timed out waiting for SSE response headers')),
        5000,
      );
      req.once('response', (h) => {
        clearTimeout(timeout);
        resolve(h);
      });
      req.once('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    expect(Number(headers[':status'])).toBe(200);
    const contentType = headers['content-type'];
    const contentTypeStr = Array.isArray(contentType)
      ? contentType.join(',')
      : contentType;
    expect(contentTypeStr).toContain('text/event-stream');

    // Drain incoming data so the stream stays open
    req.on('data', () => {});

    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));

    // Abort: req.close() sends RST_STREAM(NO_ERROR), session.close() ends the h2 session
    req.close();
    session.close();

    // Give pino a moment to flush the structured log entry
    await new Promise((resolve) => setTimeout(resolve, 500));

    const lines = await readAllBackendLogs();

    const abortLines = lines.filter(
      (line) =>
        line.includes('[SSE] Connection closed (client abort)') &&
        line.includes(correlationId),
    );

    if (abortLines.length === 0) {
      const anyForCorrelation = lines.filter((l) => l.includes(correlationId));
      const established = lines.filter(
        (l) =>
          l.includes('[SSE] Connection established') &&
          l.includes(correlationId),
      );
      console.log('[h2-abort-test] correlationId:', correlationId);
      console.log('[h2-abort-test] established lines:', established.length);
      console.log(
        '[h2-abort-test] all lines for correlation:',
        anyForCorrelation.length,
      );
      if (anyForCorrelation.length > 0) {
        console.log(
          '[h2-abort-test] sample (last 3):',
          anyForCorrelation.slice(-3).join('\n'),
        );
      }
      console.log(
        '[h2-abort-test] session errors:',
        sessionErrors.map((e) => e.message),
      );
    }

    expect(abortLines.length).toBeGreaterThan(0);

    const lastAbortLine = abortLines[abortLines.length - 1];
    const match = lastAbortLine.match(/"durationMs":\s*(\d+)/);
    expect(match).toBeTruthy();

    const durationMs = parseInt(match![1], 10);
    const propagationDelayMs = durationMs - HOLD_MS;
    console.log(
      `[h2-abort-test] durationMs=${durationMs}ms holdMs=${HOLD_MS}ms propagationDelayMs=${propagationDelayMs}ms (correlationId: ${correlationId})`,
    );

    // Negative propagation delay would mean abort fired before our intended hold —
    // possible if request errored. Bound on both sides.
    expect(propagationDelayMs).toBeGreaterThan(-50);
    expect(propagationDelayMs).toBeLessThan(200);
  }, 15000);
});
