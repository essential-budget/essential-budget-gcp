/**
 * The root `onError` (`createErrorHandler`), the one renderer of every throw.
 * Proven here on each branch so a middleware that throws an `HTTPException`
 * with an object `cause` can rely on the API-wide JSON envelope
 * `{ error, ...cause }`, and so the no-cause fallthrough (a text/plain body)
 * stays visibly what it is rather than an accident a JSON client trips on.
 */
import { describe, it, expect, afterEach } from 'bun:test';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { VersionConflictError } from '../../errors/version-conflict.error';
import { createErrorHandler } from '../error-handler';

const ORIGIN = 'https://app.example.com';

function buildApp(thrower: () => never, allowedOrigins: string[] = []) {
  const app = new Hono();
  app.onError(createErrorHandler(allowedOrigins));
  app.get('/boom', () => thrower());
  return app;
}

const originalEnv = process.env.NODE_ENV;
const originalConsoleError = console.error;

afterEach(() => {
  process.env.NODE_ENV = originalEnv;
  console.error = originalConsoleError;
});

describe('createErrorHandler', () => {
  it('renders an HTTPException with an object cause as { error, ...cause } JSON at its status', async () => {
    const app = buildApp(() => {
      throw new HTTPException(403, {
        message: 'Feature not available',
        cause: { code: 'AUTH_ERROR', message: 'Feature not available' },
      });
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({
      error: 'Feature not available',
      code: 'AUTH_ERROR',
      message: 'Feature not available',
    });
  });

  it('spreads every cause field (a rate limit’s resetDate and retryAfter ride along)', async () => {
    const app = buildApp(() => {
      throw new HTTPException(429, {
        message: 'Too many requests',
        cause: {
          code: 'RATE_LIMITED',
          retryAfter: 321,
          resetDate: '2026-09-06',
        },
      });
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: 'Too many requests',
      code: 'RATE_LIMITED',
      retryAfter: 321,
      resetDate: '2026-09-06',
    });
  });

  it('falls through to the exception’s own text/plain response when there is no cause', async () => {
    const app = buildApp(() => {
      throw new HTTPException(403, { message: 'Feature not available' });
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(403);
    expect(res.headers.get('content-type') ?? '').not.toContain(
      'application/json',
    );
    expect(await res.text()).toBe('Feature not available');
  });

  it('renders a VersionConflictError as 409 with the server’s current version and data', async () => {
    const app = buildApp(() => {
      throw new VersionConflictError('Stale write', 7, { nm: 'current' });
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'Stale write',
      code: 'VERSION_CONFLICT',
      currentVersion: 7,
      currentData: { nm: 'current' },
    });
  });

  it('adds modifiedBy to the 409 body only when the error carries one', async () => {
    const app = buildApp(() => {
      throw new VersionConflictError(
        'Stale write',
        4,
        { nm: 'current' },
        {
          kind: 'member',
          label: 'sam',
        },
      );
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'Stale write',
      code: 'VERSION_CONFLICT',
      currentVersion: 4,
      currentData: { nm: 'current' },
      modifiedBy: { kind: 'member', label: 'sam' },
    });
  });

  // toEqual treats an undefined property as absent, so the key itself is
  // checked: every other entity's 409 body must stay exactly as it was.
  it('omits the modifiedBy key when the error has none', async () => {
    const app = buildApp(() => {
      throw new VersionConflictError('Stale write', 7, { nm: 'current' });
    });

    const body = (await (await app.request('/boom')).json()) as Record<
      string,
      unknown
    >;

    expect('modifiedBy' in body).toBe(false);
  });

  it('is the logged catch-all 500 for anything else, hiding the message outside development', async () => {
    process.env.NODE_ENV = 'production';
    const logged: unknown[] = [];
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    const app = buildApp(() => {
      throw new Error('socket hang up');
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'Internal Server Error',
      message: 'An error occurred',
    });
    expect(logged).toHaveLength(1);
    expect(String(logged[0])).toContain('/boom');
  });

  it('exposes the message of an unexpected error in development only', async () => {
    process.env.NODE_ENV = 'development';
    console.error = () => {};
    const app = buildApp(() => {
      throw new Error('socket hang up');
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(500);
    expect(((await res.json()) as { message: string }).message).toBe(
      'socket hang up',
    );
  });

  it('sets the CORS headers on an error response for an allowed origin, none otherwise', async () => {
    const thrower = () => {
      throw new HTTPException(403, {
        message: 'nope',
        cause: { code: 'NOPE' },
      });
    };

    const allowed = await buildApp(thrower, [ORIGIN]).request('/boom', {
      headers: { Origin: ORIGIN },
    });
    expect(allowed.status).toBe(403);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(allowed.headers.get('Access-Control-Allow-Credentials')).toBe(
      'true',
    );

    const other = await buildApp(thrower, [ORIGIN]).request('/boom', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(other.status).toBe(403);
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
