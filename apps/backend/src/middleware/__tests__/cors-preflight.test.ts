/**
 * CORS preflight contract (bug batch R017b, D-148).
 *
 * A browser sends an `OPTIONS` preflight before a cross-origin request that
 * carries an Authorization header, and the preflight itself carries no
 * credentials. If anything but a 2xx answers it, the browser blocks the real
 * request and logs "Response to preflight request doesn't pass access control
 * check: It does not have HTTP ok status" - the console signature of D-148.
 * The app answers every preflight as its first middleware; these tests pin
 * that it keeps doing so:
 *
 * - an allowed origin gets 204 with the CORS headers, on authenticated
 *   routes too, with no Authorization header;
 * - a disallowed (or missing) origin gets 204 without them;
 * - `index.ts` registers the CORS middleware before every other middleware
 *   and route, so moving it below auth or security fails here;
 * - a control app with a guard ahead of CORS shows the failure mode (the
 *   preflight gets that guard's non-2xx and no CORS headers), which is what
 *   the ordering tests guard against.
 *
 * The real `requireAuth` guards the stub routes: a request without a bearer
 * token is rejected before any token verification or database read. Route
 * modules are NOT imported here (D-034: middleware tests must not pull route
 * modules into the import graph ahead of the route-phase mocks).
 */

import { afterAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { createCorsMiddleware, parseAllowedOrigins } from '../cors';
import { createErrorHandler } from '../error-handler';

const ALLOWED = 'https://my.eb.app';
const DISALLOWED = 'https://evil.example';

const originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
process.env.ALLOWED_ORIGINS = `${ALLOWED},https://preview.eb.app`;
afterAll(() => {
  if (originalAllowedOrigins === undefined) {
    delete process.env.ALLOWED_ORIGINS;
    return;
  }
  process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
});

const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

// The three requests the D-148 report saw fail their preflight.
const AUTHENTICATED_PATHS = [
  '/api/notifications?currentVersion=1.9.1197',
  '/api/notifications/prefs',
  '/api/users/bootstrap',
];

/** The app's order: CORS first, then auth on the routes, one error renderer. */
function buildApp(): Hono {
  const app = new Hono();
  app.use('*', createCorsMiddleware(allowedOrigins));
  app.use('/api/notifications/*', requireAuth);
  app.use('/api/notifications', requireAuth);
  app.use('/api/users/*', requireAuth);
  app.get('/api/notifications', (c) => c.json({ notifications: [] }));
  app.get('/api/notifications/prefs', (c) => c.json({}));
  app.get('/api/users/bootstrap', (c) => c.json({}));
  app.onError(createErrorHandler(allowedOrigins));
  return app;
}

function preflight(path: string, origin?: string): RequestInit {
  const headers: Record<string, string> = {
    'Access-Control-Request-Method': 'GET',
    'Access-Control-Request-Headers': 'authorization,x-correlation-id',
  };
  if (origin) headers.Origin = origin;
  return { method: 'OPTIONS', headers };
}

describe('CORS preflight (R017b)', () => {
  const app = buildApp();

  for (const path of AUTHENTICATED_PATHS) {
    it(`answers OPTIONS ${path} from an allowed origin with 204 and CORS headers, without auth`, async () => {
      const response = await app.request(path, preflight(path, ALLOWED));

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
      expect(response.headers.get('access-control-allow-credentials')).toBe(
        'true',
      );
      expect(response.headers.get('access-control-allow-methods')).toContain(
        'GET',
      );
      expect(response.headers.get('access-control-allow-headers')).toContain(
        'Authorization',
      );
      expect(response.headers.get('access-control-max-age')).toBe('86400');
      expect(response.headers.get('vary')).toBe('Origin');
    });
  }

  it('answers a disallowed origin with 204 and no CORS headers', async () => {
    const response = await app.request(
      '/api/notifications',
      preflight('/api/notifications', DISALLOWED),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('answers a preflight with no Origin with 204 and no CORS headers', async () => {
    const response = await app.request(
      '/api/notifications',
      preflight('/api/notifications'),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('still rejects the real unauthenticated GET, with CORS headers so the browser can read the 401', async () => {
    const response = await app.request('/api/notifications', {
      headers: { Origin: ALLOWED },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('access-control-allow-origin')).toBe(ALLOWED);
  });

  it('adds the CORS headers to an allowed-origin response the route produced', async () => {
    // No bearer token needed to see the after-route merge: the 401 above
    // comes from the error renderer, this one from the middleware itself.
    const open = new Hono();
    open.use('*', createCorsMiddleware(allowedOrigins));
    open.get('/api/health', (c) => c.json({ ok: true }));

    const allowed = await open.request('/api/health', {
      headers: { Origin: ALLOWED },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ALLOWED);

    const disallowed = await open.request('/api/health', {
      headers: { Origin: DISALLOWED },
    });
    expect(disallowed.status).toBe(200);
    expect(disallowed.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('control: any middleware ahead of CORS that answers first breaks the preflight (the order matters)', async () => {
    // requireAuth itself lets OPTIONS through, but a guard that does not know
    // about preflights (a limiter, a readiness gate) answers it first: the
    // browser then sees a non-2xx preflight with no CORS headers, exactly the
    // D-148 console signature. The ordering tests below keep CORS first.
    const wrong = new Hono();
    wrong.use('*', async (c) => c.json({ error: 'Too Many Requests' }, 429));
    wrong.use('*', createCorsMiddleware(allowedOrigins));
    wrong.get('/api/notifications', (c) => c.json({ notifications: [] }));

    const response = await wrong.request(
      '/api/notifications',
      preflight('/api/notifications', ALLOWED),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('index.ts registers the CORS middleware first (R017b)', () => {
  // Importing index.ts boots the server (workers, telemetry, signal
  // handlers), so its composition is read as source. Every `app.use(` and
  // `app.route(` statement at the start of a line, in file order.
  const source = readFileSync(join(import.meta.dir, '..', '..', 'index.ts'), {
    encoding: 'utf8',
  });
  const registrations = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^app\.(use|route)\(/.test(line));

  it('finds the app registrations it checks (an empty match is a failure, not a pass)', () => {
    expect(registrations.length).toBeGreaterThan(10);
    expect(
      registrations.filter((line) => line.includes('createCorsMiddleware(')),
    ).toHaveLength(1);
  });

  it('puts the CORS middleware on every path before any other middleware or route', () => {
    expect(registrations[0]).toBe(
      "app.use('*', createCorsMiddleware(allowedOrigins));",
    );
  });

  it('never registers auth or security middleware on the whole app ahead of it', () => {
    const corsIndex = registrations.findIndex((line) =>
      line.includes('createCorsMiddleware('),
    );
    const firstGuard = registrations.findIndex((line) =>
      /securityMiddleware|requireAuth|authMiddleware|rateLimit/.test(line),
    );
    expect(corsIndex).toBe(0);
    expect(firstGuard).toBeGreaterThan(corsIndex);
  });
});
