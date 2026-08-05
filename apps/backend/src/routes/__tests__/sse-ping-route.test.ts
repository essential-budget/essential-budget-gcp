/**
 * In-process HTTP tests for POST /api/sse/ping (no server, no DB, no Redis).
 *
 * The ping route's three seams are stubbed via bun:test mock.module:
 *   - verifyAuth (Firebase token check)          -> accepts `test-*` tokens
 *   - checkRateLimit (Redis sliding-window)       -> toggle allow/deny
 *   - redisService.setLiveness (Redis SET EX)     -> toggle resolve/reject
 *
 * A user-repository spy proves the route does NOT run the DB-backed auth
 * pipeline (the whole point of mounting it as a separate lightweight sub-app).
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';
import { Hono } from 'hono';
import { livenessKey } from '@eb-app/sse-server';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// Every mock below spreads the real module and gates its overrides on this
// flag, delegating back to the real binding after this file's afterAll: bun's
// mock.module is process-global with no unmock, and this file's old naked
// replacements (verifyAuth-only firebase-admin, a setLiveness-only
// redisService, a createUserRepository-only user.repository) gutted those
// namespaces for every later file in the run (D-035).
let pingMockActive = true;
afterAll(() => {
  pingMockActive = false;
});

const realFirebaseAdmin = { ...(await import('../../lib/firebase-admin')) };
const realRateLimiter = { ...(await import('../../utils/rate-limiter')) };
const realUserRepoModule = {
  ...(await import('../../repositories/user.repository')),
};

const UID = 'test-user1';
const VALID_CONN = `${UID}_1700000000000_abc123`;

// Firebase-only auth seam: mirror the emulator behavior (a `test-*` token
// decodes to uid = token); anything else throws like a bad token.
const verifyAuth = mock(async (token: string) => {
  if (token.startsWith('test-')) {
    return { uid: token } as { uid: string };
  }
  throw new Error('invalid token');
});
mock.module('../../lib/firebase-admin', () => ({
  ...realFirebaseAdmin,
  verifyAuth: ((token: string) =>
    pingMockActive
      ? verifyAuth(token)
      : realFirebaseAdmin.verifyAuth(
          token,
        )) as typeof realFirebaseAdmin.verifyAuth,
}));

let rateAllowed = true;
const checkRateLimit = mock(async () => ({
  allowed: rateAllowed,
  remaining: rateAllowed ? 29 : 0,
  resetInSeconds: 60,
}));
mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiter,
  checkRateLimit: ((
    ...args: Parameters<typeof realRateLimiter.checkRateLimit>
  ) =>
    pingMockActive
      ? checkRateLimit()
      : realRateLimiter.checkRateLimit(
          ...args,
        )) as typeof realRateLimiter.checkRateLimit,
}));

let livenessShouldThrow = false;
const setLiveness = mock(async () => {
  if (livenessShouldThrow) throw new Error('redis down');
});
// redisService is a singleton OBJECT: spyOn patches the one instance every
// importer holds, at call time, in any load order. Replacing it via
// mock.module broke files that spyOn the real singleton (icon-generation-
// cache), so the module is never mocked here.
import { redisService } from '../../services/redis';
const setLivenessSpy = spyOn(redisService, 'setLiveness').mockImplementation(
  setLiveness as typeof redisService.setLiveness,
);
afterAll(() => {
  setLivenessSpy.mockRestore();
});

// Regression guard: the ping route must never touch the users table. If a
// future change reintroduces the full authMiddleware, findByFirebaseUid would
// fire and this spy would catch it.
const findByFirebaseUid = mock(async () => null);
mock.module('../../repositories/user.repository', () => ({
  ...realUserRepoModule,
  createUserRepository: (
    ...args: Parameters<typeof realUserRepoModule.createUserRepository>
  ) =>
    pingMockActive
      ? ({ findByFirebaseUid } as unknown as ReturnType<
          typeof realUserRepoModule.createUserRepository
        >)
      : realUserRepoModule.createUserRepository(...args),
}));

const { default: pingApp } = await import('../sse-ping');

const app = new Hono();
app.route('/api/sse', pingApp);

function ping(
  body: unknown,
  opts: {
    token?: string | null;
    contentLength?: string;
    connectionIdHeader?: string;
  } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (opts.token !== null) {
    headers['Authorization'] = `Bearer ${opts.token ?? UID}`;
  }
  if (opts.contentLength !== undefined) {
    headers['Content-Length'] = opts.contentLength;
  }
  if (opts.connectionIdHeader !== undefined) {
    headers['X-SSE-Connection-ID'] = opts.connectionIdHeader;
  }
  return app.request('/api/sse/ping', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/sse/ping', () => {
  beforeEach(() => {
    rateAllowed = true;
    livenessShouldThrow = false;
    verifyAuth.mockClear();
    checkRateLimit.mockClear();
    setLiveness.mockClear();
    findByFirebaseUid.mockClear();
  });

  it('returns 204 and writes the liveness key for a well-formed ping', async () => {
    const res = await ping({ connectionId: VALID_CONN });

    expect(res.status).toBe(204);
    expect(setLiveness).toHaveBeenCalledTimes(1);
    // Key is derived server-side; TTL is the ~90s liveness window.
    const [, ttl] = setLiveness.mock.calls[0] as unknown as [string, number];
    expect(ttl).toBe(90);
  });

  it('does NOT perform a DB user lookup (no full auth pipeline)', async () => {
    await ping({ connectionId: VALID_CONN });

    expect(verifyAuth).toHaveBeenCalledTimes(1);
    expect(findByFirebaseUid).not.toHaveBeenCalled();
  });

  it('returns 401 when the Authorization header is missing', async () => {
    const res = await ping({ connectionId: VALID_CONN }, { token: null });
    expect(res.status).toBe(401);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('returns 401 when the token is invalid', async () => {
    const res = await ping({ connectionId: VALID_CONN }, { token: 'garbage' });
    expect(res.status).toBe(401);
  });

  it('returns 400 for a malformed JSON body', async () => {
    const res = await ping('{ not json', {});
    expect(res.status).toBe(400);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('accepts the connectionId header without parsing the JSON body', async () => {
    const res = await ping('{ not json', {
      connectionIdHeader: VALID_CONN,
    });

    expect(res.status).toBe(204);
    expect(setLiveness).toHaveBeenCalledTimes(1);
    const [key, ttl] = setLiveness.mock.calls[0] as unknown as [string, number];
    expect(key).toBe(livenessKey(VALID_CONN, UID));
    expect(ttl).toBe(90);
  });

  it('returns 400 when connectionId is missing', async () => {
    const res = await ping({});
    expect(res.status).toBe(400);
  });

  it('accepts an opaque connectionId and scopes the liveness key to the authenticated uid', async () => {
    const opaqueConnectionId = 'someoneelse_1_abc';
    const res = await ping({ connectionId: opaqueConnectionId });

    expect(res.status).toBe(204);
    expect(setLiveness).toHaveBeenCalledTimes(1);
    const [key, ttl] = setLiveness.mock.calls[0] as unknown as [string, number];
    expect(key).toBe(livenessKey(opaqueConnectionId, UID));
    expect(ttl).toBe(90);
  });

  it('returns 400 for an over-length connectionId (validator, body under the size cap)', async () => {
    // 300-char id: over MAX_CONNECTION_ID_LENGTH (256) but the whole body is
    // still well under MAX_BODY_BYTES, so this exercises the connectionId
    // validator, not the body-size guard.
    const overLong = `${UID}_` + 'x'.repeat(300);
    const res = await ping({ connectionId: overLong });
    expect(res.status).toBe(400);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('returns 400 for an oversized body (real payload over the cap)', async () => {
    // A genuinely large body (real Content-Length > 1KB): bodyLimit counts
    // bytes off the request and rejects before parsing. This is the guard that
    // a header-only check could not enforce for chunked/headerless requests.
    const res = await ping({ connectionId: VALID_CONN, pad: 'x'.repeat(2000) });
    expect(res.status).toBe(400);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('returns 400 when a lying Content-Length exceeds the cap', async () => {
    const res = await ping(
      { connectionId: VALID_CONN },
      { contentLength: '99999' },
    );
    expect(res.status).toBe(400);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('returns 429 when rate limited', async () => {
    rateAllowed = false;
    const res = await ping({ connectionId: VALID_CONN });
    expect(res.status).toBe(429);
    expect(setLiveness).not.toHaveBeenCalled();
  });

  it('returns 500 when the liveness write fails', async () => {
    livenessShouldThrow = true;
    const res = await ping({ connectionId: VALID_CONN });
    expect(res.status).toBe(500);
  });
});
