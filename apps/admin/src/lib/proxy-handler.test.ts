// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// R9/R10's evidence: `fetch` is stubbed and the admin key module is replaced
// at its boundary (its own test covers Secret Manager). Everything else is
// real: the session store, the allowlist, the env contract, the path
// allowlist and the token refresh.
const { getAdminKey } = vi.hoisted(() => ({ getAdminKey: vi.fn() }));
vi.mock('@/lib/admin-key', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-key')>()),
  getAdminKey,
}));
// The token module stays real; the wrapper only lets one test inject the
// failure the real module can never produce (a non-UpstreamAuthError).
vi.mock('@/lib/upstream-token', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/upstream-token')>();
  return { ...actual, getUpstreamIdToken: vi.fn(actual.getUpstreamIdToken) };
});

import { AdminKeyUnavailableError } from './admin-key';
import { _resetForTesting as resetEnv } from './env';
import { FORWARDED_REQUEST_HEADERS, handleProxy } from './proxy-handler';
import { SESSION_COOKIE } from './session-cookie';
import { parseSetCookie } from './test-support/set-cookie';
import {
  _resetForTesting as resetSessions,
  createSession,
  getSession,
  getSessionStore,
  type AdminSession,
} from './session-store';
import {
  _resetForTesting as resetLocks,
  getUpstreamIdToken,
  REFRESH_MARGIN_MS,
} from './upstream-token';

const getUpstreamIdTokenMock = vi.mocked(getUpstreamIdToken);

const NOW = new Date('2026-09-05T10:00:00Z').getTime();
const BASE_URL = 'http://localhost:3000';
const ADMIN_KEY = 'Ak9Zv2Lp7-test-admin-key-Qt4Wm1Ns8';
const ID_TOKEN = 'Id7Tk2Lp9-test-id-token-Zt4Wm1Ns8';
const NEW_ID_TOKEN = 'Id7Tk2Lp9-test-id-token-REFRESHED';
const REFRESH_TOKEN = 'Rf7Qx2Lp9-test-refresh-Zt4Wm1Ns8Kb6';

const ENV = {
  FIREBASE_PROJECT_ID: 'eb-admin-test-project',
  ADMIN_ALLOWED_EMAILS: 'staff@example.com',
  ADMIN_API_BASE_URL: BASE_URL,
  ADMIN_API_KEY_SECRET: 'projects/p/secrets/s/versions/latest',
  NEXT_PUBLIC_FIREBASE_API_KEY: 'public-web-api-key-placeholder',
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
} as const;

function stubEnv(overrides: Partial<Record<keyof typeof ENV, string>> = {}) {
  resetEnv();
  const values = { ...ENV, ...overrides };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

function signedIn(ttlMs = 60 * 60 * 1000): AdminSession {
  return createSession({
    uid: 'uid-1',
    email: 'staff@example.com',
    idToken: ID_TOKEN,
    refreshToken: REFRESH_TOKEN,
    idTokenExpiresAt: NOW + ttlMs,
  });
}

interface CallOptions {
  method?: string;
  cookie?: string | null;
  headers?: Record<string, string>;
  body?: BodyInit;
  search?: string;
}

function call(
  path: string,
  { method = 'GET', cookie, headers = {}, body, search = '' }: CallOptions = {},
): Promise<Response> {
  const all = new Headers(headers);
  if (cookie) all.set('cookie', cookie);
  const request = new Request(`http://127.0.0.1:3100/proxy/${path}${search}`, {
    method,
    headers: all,
    body,
  });
  return handleProxy(request, path.split('/'));
}

function cookieFor(session: AdminSession): string {
  return `${SESSION_COOKIE}=${session.id}`;
}

function upstream(
  body: BodyInit | null,
  init: ResponseInit & { headers?: Record<string, string> } = {},
): Response {
  return new Response(body, init);
}

function stubFetch(...responses: Array<Response | Error>) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function fetchCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as unknown as [
    string,
    RequestInit & { headers: Headers; body: Uint8Array | null },
  ];
  const headers =
    init.headers instanceof Headers
      ? Object.fromEntries(init.headers.entries())
      : (init.headers as Record<string, string>);
  return { url, init, headers };
}

async function expectFailure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  expect(await response.json()).toEqual({ error: expect.any(String), code });
}

let logs: Array<ReturnType<typeof vi.spyOn>>;

beforeEach(() => {
  resetSessions();
  resetLocks();
  stubEnv();
  getAdminKey.mockReset().mockResolvedValue(ADMIN_KEY);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  logs = (['debug', 'log', 'info', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetSessions();
  resetLocks();
  resetEnv();
});

// The clearing cookie the session-ending refusals carry (R7; branch review A1/B3).
function expectClearingCookie(response: Response) {
  const header = response.headers.get('set-cookie');
  expect(header).not.toBeNull();
  const cookie = parseSetCookie(header!);
  expect(cookie.name).toBe(SESSION_COOKIE);
  expect(cookie.value).toBe('');
  expect(cookie.attributes).toEqual({
    path: '/',
    'max-age': '0',
    httponly: true,
    secure: true,
    samesite: 'lax',
  });
}

describe('handleProxy: same-origin gate for non-GET (branch review B1)', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'answers 403 CROSS_SITE for a cross-site %s before touching the session',
    async (method) => {
      const fetchMock = stubFetch();
      const session = signedIn();
      const response = await call('api/admin/x', {
        method,
        cookie: cookieFor(session),
        headers: { 'sec-fetch-site': 'cross-site' },
        body: method === 'DELETE' ? undefined : '{}',
      });
      await expectFailure(response, 403, 'CROSS_SITE');
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(getSessionStore().size).toBe(1);
    },
  );

  it('refuses a POST whose Origin is another site when Sec-Fetch-Site is absent', async () => {
    const fetchMock = stubFetch();
    const session = signedIn();
    const response = await call('api/admin/x', {
      method: 'POST',
      cookie: cookieFor(session),
      headers: { origin: 'https://evil.example' },
      body: '{}',
    });
    await expectFailure(response, 403, 'CROSS_SITE');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lets a same-origin POST through to the upstream call', async () => {
    const fetchMock = stubFetch(upstream('{"ok":true}', { status: 200 }));
    const session = signedIn();
    const response = await call('api/admin/x', {
      method: 'POST',
      cookie: cookieFor(session),
      headers: {
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: '{"a":1}',
    });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not gate GET (a top-level navigation is a read the browser cannot read cross-origin)', async () => {
    const fetchMock = stubFetch(upstream('{"status":"ok"}', { status: 200 }));
    const session = signedIn();
    const response = await call('api/health', {
      cookie: cookieFor(session),
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('handleProxy: the session-ending refusals clear the cookie (R7)', () => {
  it('401 NO_SESSION carries the clearing Set-Cookie', async () => {
    stubFetch();
    const response = await call('api/health', {
      cookie: `${SESSION_COOKIE}=${'0'.repeat(64)}`,
    });
    await expectFailure(response, 401, 'NO_SESSION');
    expectClearingCookie(response);
  });

  it('403 NOT_ALLOWLISTED carries the clearing Set-Cookie', async () => {
    stubFetch();
    const session = createSession({
      uid: 'uid-gone',
      email: 'gone@example.com',
      idToken: 'id',
      refreshToken: 'refresh',
      idTokenExpiresAt: NOW + 3_600_000,
    });
    const response = await call('api/health', { cookie: cookieFor(session) });
    await expectFailure(response, 403, 'NOT_ALLOWLISTED');
    expectClearingCookie(response);
  });

  it('404 NOT_PROXIED and 503 ADMIN_KEY_UNAVAILABLE do not touch the cookie', async () => {
    stubFetch();
    const session = signedIn();
    const notProxied = await call('api/budgets', {
      cookie: cookieFor(session),
    });
    await expectFailure(notProxied, 404, 'NOT_PROXIED');
    expect(notProxied.headers.get('set-cookie')).toBeNull();
    getAdminKey.mockRejectedValueOnce(new AdminKeyUnavailableError('nope'));
    const noKey = await call('api/health', { cookie: cookieFor(session) });
    await expectFailure(noKey, 503, 'ADMIN_KEY_UNAVAILABLE');
    expect(noKey.headers.get('set-cookie')).toBeNull();
  });
});

describe('handleProxy: before any upstream call', () => {
  it('answers 401 NO_SESSION without a cookie and calls nothing', async () => {
    const fetchMock = stubFetch();
    await expectFailure(await call('api/health'), 401, 'NO_SESSION');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAdminKey).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown id', `${SESSION_COOKIE}=${'0'.repeat(64)}`],
    ['an empty value', `${SESSION_COOKIE}=`],
    ['another cookie only', 'other=1; sidebar=open'],
  ])('answers 401 NO_SESSION for %s', async (_name, cookie) => {
    signedIn();
    const fetchMock = stubFetch();
    await expectFailure(
      await call('api/health', { cookie }),
      401,
      'NO_SESSION',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 401 NO_SESSION for an expired session', async () => {
    const session = signedIn();
    const fetchMock = stubFetch();
    vi.setSystemTime(NOW + 8 * 60 * 60 * 1000);
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      401,
      'NO_SESSION',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('finds the session cookie among others in the Cookie header', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{"status":"ok"}'));
    const response = await call('api/health', {
      cookie: `a=1; ${SESSION_COOKIE}=${session.id} ;b=2`,
    });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers 403 NOT_ALLOWLISTED, drops the session and calls nothing when the email left the allowlist (R6)', async () => {
    const session = signedIn();
    stubEnv({ ADMIN_ALLOWED_EMAILS: 'someone-else@example.com' });
    const fetchMock = stubFetch();
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      403,
      'NOT_ALLOWLISTED',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAdminKey).not.toHaveBeenCalled();
    expect(getSession(session.id)).toBeNull();
  });

  it('answers 403 when the allowlist is empty (fail closed)', async () => {
    const session = signedIn();
    stubEnv({ ADMIN_ALLOWED_EMAILS: '' });
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      403,
      'NOT_ALLOWLISTED',
    );
  });

  it.each([
    'api/budgets/x',
    'api/users',
    'api/healthz',
    'api/admin',
    'api/../api/health',
    'admin/users',
  ])('answers 404 NOT_PROXIED for %s and calls nothing (R10)', async (path) => {
    const session = signedIn();
    const fetchMock = stubFetch();
    await expectFailure(
      await call(path, { cookie: cookieFor(session) }),
      404,
      'NOT_PROXIED',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAdminKey).not.toHaveBeenCalled();
    expect(getSession(session.id)).toBe(session);
  });

  it('answers 404 for an empty segment and for no segments', async () => {
    const session = signedIn();
    const fetchMock = stubFetch();
    const request = (segments: string[]) =>
      handleProxy(
        new Request('http://127.0.0.1:3100/proxy/', {
          headers: { cookie: cookieFor(session) },
        }),
        segments,
      );
    await expectFailure(
      await request(['api', '', 'health']),
      404,
      'NOT_PROXIED',
    );
    await expectFailure(await request([]), 404, 'NOT_PROXIED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 ADMIN_KEY_UNAVAILABLE and calls nothing when the key cannot be read', async () => {
    const session = signedIn();
    getAdminKey.mockRejectedValueOnce(
      new AdminKeyUnavailableError('Could not load the default credentials'),
    );
    const fetchMock = stubFetch();
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      503,
      'ADMIN_KEY_UNAVAILABLE',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getSession(session.id)).toBe(session);
  });

  it('lets an unexpected admin-key error propagate rather than masking it', async () => {
    const session = signedIn();
    getAdminKey.mockRejectedValueOnce(new Error('programming error'));
    await expect(
      call('api/health', { cookie: cookieFor(session) }),
    ).rejects.toThrow('programming error');
  });

  it('lets an unexpected token error propagate rather than masking it as 401', async () => {
    const session = signedIn();
    const fetchMock = stubFetch();
    getUpstreamIdTokenMock.mockRejectedValueOnce(
      new Error('programming error'),
    );
    await expect(
      call('api/health', { cookie: cookieFor(session) }),
    ).rejects.toThrow('programming error');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 401 with the refresh error code, drops the session and never reaches upstream when the refresh fails', async () => {
    const session = signedIn(1_000);
    const fetchMock = stubFetch(
      new Response(
        JSON.stringify({ error: { code: 400, message: 'USER_DISABLED' } }),
        { status: 400 },
      ),
    );
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      401,
      'USER_DISABLED',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchCall(fetchMock).url).toMatch(
      /^https:\/\/securetoken\.googleapis\.com\/v1\/token\?key=/,
    );
    expect(getSession(session.id)).toBeNull();
  });

  it('the refresh-failure 401 carries the clearing Set-Cookie (R7)', async () => {
    const session = signedIn(1_000);
    stubFetch(
      new Response(
        JSON.stringify({ error: { code: 400, message: 'USER_DISABLED' } }),
        { status: 400 },
      ),
    );
    const response = await call('api/health', { cookie: cookieFor(session) });
    expect(response.status).toBe(401);
    expectClearingCookie(response);
  });
});

describe('handleProxy: the upstream call', () => {
  it.each([
    ['api/health', ''],
    ['api/users/profile', ''],
    ['api/admin/users', '?q=a%20b&page=2'],
    ['api/admin/users/abc/notes', ''],
  ])(
    'forwards %s%s to ADMIN_API_BASE_URL with the path and query unchanged',
    async (path, search) => {
      const session = signedIn();
      const fetchMock = stubFetch(upstream('{}'));
      const response = await call(path, { cookie: cookieFor(session), search });
      expect(response.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const { url, init } = fetchCall(fetchMock);
      expect(url).toBe(`${BASE_URL}/${path}${search}`);
      expect(init.method).toBe('GET');
      expect(init.cache).toBe('no-store');
      expect(init.redirect).toBe('manual');
      expect(init.body).toBeNull();
    },
  );

  it('tolerates a trailing slash on ADMIN_API_BASE_URL', async () => {
    stubEnv({ ADMIN_API_BASE_URL: `${BASE_URL}/` });
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    await call('api/health', { cookie: cookieFor(session) });
    expect(fetchCall(fetchMock).url).toBe(`${BASE_URL}/api/health`);
  });

  it('re-encodes a decoded segment so it cannot escape the allowlisted path', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    await handleProxy(
      new Request('http://127.0.0.1:3100/proxy/api/admin/users/x', {
        headers: { cookie: cookieFor(session) },
      }),
      ['api', 'admin', 'users', 'a/b?c#d'],
    );
    expect(fetchCall(fetchMock).url).toBe(
      `${BASE_URL}/api/admin/users/a%2Fb%3Fc%23d`,
    );
    expect(new URL(fetchCall(fetchMock).url).origin).toBe(BASE_URL);
  });

  it('sends exactly accept, content-type, x-correlation-id, authorization and x-admin-key, and never cookie, origin or host (R9)', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    await call('api/admin/users', {
      method: 'POST',
      cookie: cookieFor(session),
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-correlation-id': 'corr-123',
        // Same origin as the request URL: the header-filtering assertion
        // below is about what crosses upstream, not the same-origin gate.
        origin: 'http://127.0.0.1:3100',
        referer: 'http://127.0.0.1:3100/support',
        'user-agent': 'browser',
        'x-forwarded-for': '10.0.0.1',
        'x-admin-key': 'spoofed-by-the-browser',
        authorization: 'Bearer spoofed-by-the-browser',
      },
      body: '{}',
    });
    expect(fetchCall(fetchMock).headers).toEqual({
      accept: 'application/json',
      'content-type': 'application/json',
      'x-correlation-id': 'corr-123',
      authorization: `Bearer ${ID_TOKEN}`,
      'x-admin-key': ADMIN_KEY,
    });
  });

  it('omits the optional headers the browser did not send', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    await call('api/health', { cookie: cookieFor(session) });
    expect(fetchCall(fetchMock).headers).toEqual({
      authorization: `Bearer ${ID_TOKEN}`,
      'x-admin-key': ADMIN_KEY,
    });
    expect([...FORWARDED_REQUEST_HEADERS].sort()).toEqual([
      'accept',
      'content-type',
      'x-correlation-id',
    ]);
  });

  it('uses the stored ID token as the bearer, never the session id', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    await call('api/health', { cookie: cookieFor(session) });
    const { headers } = fetchCall(fetchMock);
    expect(headers.authorization).toBe(`Bearer ${ID_TOKEN}`);
    expect(headers.authorization).not.toContain(session.id);
  });

  it('refreshes a near-expiry token first and sends the new bearer (R8)', async () => {
    const session = signedIn(REFRESH_MARGIN_MS - 1);
    const fetchMock = stubFetch(
      new Response(
        JSON.stringify({
          id_token: NEW_ID_TOKEN,
          refresh_token: REFRESH_TOKEN,
          expires_in: '3600',
        }),
        { status: 200 },
      ),
      upstream('{}'),
    );
    const response = await call('api/health', { cookie: cookieFor(session) });
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchCall(fetchMock, 1).headers.authorization).toBe(
      `Bearer ${NEW_ID_TOKEN}`,
    );
    expect(getSession(session.id)?.idToken).toBe(NEW_ID_TOKEN);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'forwards a %s body byte for byte',
    async (method) => {
      const session = signedIn();
      const fetchMock = stubFetch(upstream(null, { status: 204 }));
      const bytes = new Uint8Array([0, 1, 2, 0xff, 0x7b, 0x22, 0xc3, 0xa9]);
      await call('api/admin/users', {
        method,
        cookie: cookieFor(session),
        headers: { 'content-type': 'application/octet-stream' },
        body: bytes,
      });
      const { init } = fetchCall(fetchMock);
      expect(init.method).toBe(method);
      expect(init.body).toBeInstanceOf(Uint8Array);
      expect([...(init.body as Uint8Array)]).toEqual([...bytes]);
    },
  );

  it('forwards a JSON body unchanged', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{}'));
    const json = '{"note":"héllo","n":1}';
    await call('api/admin/users/abc/notes', {
      method: 'POST',
      cookie: cookieFor(session),
      headers: { 'content-type': 'application/json' },
      body: json,
    });
    const { init } = fetchCall(fetchMock);
    expect(new TextDecoder().decode(init.body as Uint8Array)).toBe(json);
  });

  it('sends no body for a DELETE without one, and none for GET', async () => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream(null, { status: 204 }));
    await call('api/admin/users/abc', {
      method: 'DELETE',
      cookie: cookieFor(session),
    });
    expect(fetchCall(fetchMock).init.body).toBeNull();
  });
});

describe('handleProxy: the upstream response', () => {
  it('passes the status, the body bytes and content-type through unchanged', async () => {
    const session = signedIn();
    const body = '{"status":"ok"}';
    stubFetch(
      upstream(body, {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }),
    );
    const response = await call('api/health', { cookie: cookieFor(session) });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'application/json; charset=utf-8',
    );
    expect(await response.text()).toBe(body);
  });

  it('passes an upstream 401 through unchanged, with one upstream call and no retry (R9)', async () => {
    const session = signedIn();
    const body = JSON.stringify({
      error: 'Invalid authentication',
      code: 'AUTH_INVALID',
      message: 'Your session has expired. Please sign in again.',
    });
    const fetchMock = stubFetch(
      upstream(body, {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const response = await call('api/users/profile', {
      cookie: cookieFor(session),
    });
    expect(response.status).toBe(401);
    expect(await response.text()).toBe(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The admin session is the proxy's, not the backend's, so it stays.
    expect(getSession(session.id)).toBe(session);
  });

  it.each([403, 404, 500])('passes an upstream %s through', async (status) => {
    const session = signedIn();
    const fetchMock = stubFetch(upstream('{"error":"x"}', { status }));
    const response = await call('api/users/profile', {
      cookie: cookieFor(session),
    });
    expect(response.status).toBe(status);
    expect(await response.text()).toBe('{"error":"x"}');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers a bodyless 204 for an upstream 204', async () => {
    const session = signedIn();
    stubFetch(upstream(null, { status: 204 }));
    const response = await call('api/admin/users/abc', {
      method: 'DELETE',
      cookie: cookieFor(session),
    });
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it('never forwards an upstream set-cookie, nor any header but content-type', async () => {
    const session = signedIn();
    stubFetch(
      upstream('{}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'set-cookie': 'backend=1; Path=/',
          'x-correlation-id': 'corr-1',
          'access-control-allow-origin': 'https://app.example.com',
          'cache-control': 'private',
        },
      }),
    );
    const response = await call('api/health', { cookie: cookieFor(session) });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect([...response.headers.keys()]).toEqual(['content-type']);
  });

  it('answers 502 UPSTREAM_UNREACHABLE on a network failure, logging the reason but no credential', async () => {
    const session = signedIn();
    stubFetch(new TypeError('fetch failed: ECONNREFUSED 127.0.0.1:3000'));
    await expectFailure(
      await call('api/health', { cookie: cookieFor(session) }),
      502,
      'UPSTREAM_UNREACHABLE',
    );
    const text = logs
      .flatMap((spy) => spy.mock.calls)
      .flatMap((c) => c.map(String))
      .join('\n');
    expect(text).toContain('ECONNREFUSED');
    expect(text).not.toContain(ADMIN_KEY);
    expect(text).not.toContain(ID_TOKEN);
    expect(text).not.toContain(REFRESH_TOKEN);
    expect(getSession(session.id)).toBe(session);
  });

  it('writes neither the admin key nor a token to any log line on the happy path', async () => {
    const session = signedIn();
    stubFetch(upstream('{}'));
    await call('api/health', { cookie: cookieFor(session) });
    const text = logs
      .flatMap((spy) => spy.mock.calls)
      .flatMap((c) => c.map(String))
      .join('\n');
    expect(text).not.toContain(ADMIN_KEY);
    expect(text).not.toContain(ID_TOKEN);
    expect(text).not.toContain(REFRESH_TOKEN);
    expect(getSessionStore().size).toBe(1);
  });
});
