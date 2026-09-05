// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetForTesting as resetEnv } from './env';
import {
  _resetForTesting as resetSessions,
  createSession,
  getSession,
  getSessionStore,
  type AdminSession,
} from './session-store';
import {
  _resetForTesting,
  getRefreshLocks,
  getUpstreamIdToken,
  REFRESH_MARGIN_MS,
  refreshTokenUrl,
  UpstreamAuthError,
} from './upstream-token';

// R8's evidence: `fetch` is the only thing stubbed. Every assertion is on
// what leaves this module (the URL, the form body, the cache mode) and on
// what it does to the session store.

const NOW = new Date('2026-09-05T10:00:00Z').getTime();
const API_KEY = 'public-web-api-key-placeholder';
// Values that look like nothing else in the process, so a substring leak into
// a log line or a URL is unambiguous.
const REFRESH_TOKEN = 'Rf7Qx2Lp9-test-refresh-Zt4Wm1Ns8Kb6';
const NEW_REFRESH_TOKEN = 'Rf7Qx2Lp9-test-refresh-ROTATED-Kb6';
const OLD_ID_TOKEN = 'id-token-old';
const NEW_ID_TOKEN = 'id-token-new';

const ENV = {
  FIREBASE_PROJECT_ID: 'eb-admin-test-project',
  ADMIN_ALLOWED_EMAILS: 'staff@example.com',
  ADMIN_API_BASE_URL: 'http://localhost:3000',
  ADMIN_API_KEY_SECRET: 'projects/p/secrets/s/versions/latest',
  NEXT_PUBLIC_FIREBASE_API_KEY: API_KEY,
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
} as const;

function stubEnv(overrides: Partial<Record<keyof typeof ENV, string>> = {}) {
  const values = { ...ENV, ...overrides };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

function makeSession(ttlMs: number): AdminSession {
  return createSession({
    uid: 'uid-1',
    email: 'staff@example.com',
    idToken: OLD_ID_TOKEN,
    refreshToken: REFRESH_TOKEN,
    idTokenExpiresAt: NOW + ttlMs,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function refreshed(overrides: Record<string, unknown> = {}): Response {
  return jsonResponse({
    id_token: NEW_ID_TOKEN,
    refresh_token: NEW_REFRESH_TOKEN,
    expires_in: '3600',
    token_type: 'Bearer',
    user_id: 'uid-1',
    project_id: '123',
    ...overrides,
  });
}

function googleError(message: string, status = 400): Response {
  return jsonResponse(
    { error: { code: status, message, status: 'X' } },
    status,
  );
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

function loggedText(spies: Array<ReturnType<typeof vi.spyOn>>): string {
  return spies
    .flatMap((spy) => spy.mock.calls)
    .flatMap((call) => call.map((arg: unknown) => String(arg)))
    .join('\n');
}

let logs: Array<ReturnType<typeof vi.spyOn>>;

beforeEach(() => {
  _resetForTesting();
  resetSessions();
  resetEnv();
  stubEnv();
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
  _resetForTesting();
  resetSessions();
  resetEnv();
});

describe('refreshTokenUrl', () => {
  it("is Google's Secure Token endpoint with the public web API key", () => {
    expect(refreshTokenUrl()).toBe(
      `https://securetoken.googleapis.com/v1/token?key=${API_KEY}`,
    );
  });

  it('is the Auth emulator on 127.0.0.1:9099 in emulator mode', () => {
    stubEnv({ NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'true' });
    expect(refreshTokenUrl()).toBe(
      `http://127.0.0.1:9099/securetoken.googleapis.com/v1/token?key=${API_KEY}`,
    );
  });

  it('URL-encodes the key', () => {
    stubEnv({ NEXT_PUBLIC_FIREBASE_API_KEY: 'a b&c' });
    expect(refreshTokenUrl()).toMatch(/\?key=a%20b%26c$/);
  });
});

describe('getUpstreamIdToken (R8)', () => {
  it('returns the stored token without a refresh while more than 5 minutes remain', async () => {
    const fetchMock = stubFetch();
    const session = makeSession(REFRESH_MARGIN_MS + 1);
    await expect(getUpstreamIdToken(session)).resolves.toBe(OLD_ID_TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getSession(session.id)).toBe(session);
  });

  it('refreshes exactly once when 5 minutes or less remain and returns the new id_token', async () => {
    const fetchMock = stubFetch(refreshed());
    const session = makeSession(REFRESH_MARGIN_MS);

    await expect(getUpstreamIdToken(session)).resolves.toBe(NEW_ID_TOKEN);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      `https://securetoken.googleapis.com/v1/token?key=${API_KEY}`,
    );
    expect(init.method).toBe('POST');
    expect(init.cache).toBe('no-store');
    expect(init.headers).toEqual({
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(init.body).toBe(
      `grant_type=refresh_token&refresh_token=${REFRESH_TOKEN}`,
    );
  });

  it('stores the new id_token, refresh_token and expiry on the session', async () => {
    stubFetch(refreshed({ expires_in: 3600 }));
    const session = makeSession(1_000);
    await getUpstreamIdToken(session);
    expect(getSession(session.id)).toEqual({
      ...session,
      idToken: NEW_ID_TOKEN,
      refreshToken: NEW_REFRESH_TOKEN,
      idTokenExpiresAt: NOW + 3_600_000,
    });
  });

  it('serves the refreshed token from the store on the next call, with no second refresh', async () => {
    const fetchMock = stubFetch(refreshed());
    const session = makeSession(1_000);
    await getUpstreamIdToken(session);
    // The caller still holds the pre-refresh record.
    await expect(getUpstreamIdToken(session)).resolves.toBe(NEW_ID_TOKEN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one refresh between concurrent callers for the same session', async () => {
    let release: (value: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const session = makeSession(1_000);

    const first = getUpstreamIdToken(session);
    const second = getUpstreamIdToken(session);
    const third = getUpstreamIdToken(session);
    expect(getRefreshLocks().size).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    release(refreshed());
    await expect(Promise.all([first, second, third])).resolves.toEqual([
      NEW_ID_TOKEN,
      NEW_ID_TOKEN,
      NEW_ID_TOKEN,
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getRefreshLocks().size).toBe(0);
  });

  it('refreshes different sessions independently', async () => {
    const fetchMock = stubFetch(
      refreshed({ id_token: 'new-a' }),
      refreshed({ id_token: 'new-b' }),
    );
    const a = makeSession(1_000);
    const b = makeSession(1_000);
    await expect(
      Promise.all([getUpstreamIdToken(a), getUpstreamIdToken(b)]),
    ).resolves.toEqual(['new-a', 'new-b']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the emulator endpoint in emulator mode', async () => {
    stubEnv({ NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'true' });
    const fetchMock = stubFetch(refreshed());
    await getUpstreamIdToken(makeSession(1_000));
    expect((fetchMock.mock.calls as unknown as [string][])[0][0]).toBe(
      `http://127.0.0.1:9099/securetoken.googleapis.com/v1/token?key=${API_KEY}`,
    );
  });

  it.each([
    ['TOKEN_EXPIRED'],
    ['USER_DISABLED'],
    ['USER_NOT_FOUND'],
    ['INVALID_REFRESH_TOKEN'],
  ])(
    "drops the session and throws Google's %s on a rejected refresh",
    async (code) => {
      const fetchMock = stubFetch(googleError(code));
      const session = makeSession(1_000);
      const error = await getUpstreamIdToken(session).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UpstreamAuthError);
      expect(error).toMatchObject({ name: 'UpstreamAuthError', code });
      expect(getSession(session.id)).toBeNull();
      expect(getSessionStore().size).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getRefreshLocks().size).toBe(0);
    },
  );

  it.each<[string, Response | Error]>([
    ['a network error', new TypeError('fetch failed')],
    ['a non-JSON error body', new Response('<html>', { status: 502 })],
    ['an error message that is not a code', googleError('Bad Request: x')],
    ['a 200 without id_token', refreshed({ id_token: undefined })],
    ['a 200 without refresh_token', refreshed({ refresh_token: '' })],
    ['a 200 with a bad expires_in', refreshed({ expires_in: 'soon' })],
    ['a 200 with a non-object body', jsonResponse('ok')],
  ])('drops the session and throws REFRESH_FAILED on %s', async (_n, r) => {
    stubFetch(r);
    const session = makeSession(1_000);
    await expect(getUpstreamIdToken(session)).rejects.toMatchObject({
      code: 'REFRESH_FAILED',
    });
    expect(getSession(session.id)).toBeNull();
  });

  it('refuses a session the store no longer holds', async () => {
    const fetchMock = stubFetch();
    const session = makeSession(1_000);
    resetSessions();
    await expect(getUpstreamIdToken(session)).rejects.toMatchObject({
      code: 'NO_SESSION',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses when the session expires while the refresh is in flight', async () => {
    let release: (value: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      ),
    );
    const session = makeSession(1_000);
    const pending = getUpstreamIdToken(session);
    resetSessions();
    release(refreshed());
    await expect(pending).rejects.toMatchObject({ code: 'NO_SESSION' });
  });

  it('does not retry after a failure: the next call starts from a missing session', async () => {
    const fetchMock = stubFetch(googleError('USER_DISABLED'));
    const session = makeSession(1_000);
    await getUpstreamIdToken(session).catch(() => undefined);
    await expect(getUpstreamIdToken(session)).rejects.toMatchObject({
      code: 'NO_SESSION',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never writes either refresh token to a log line, on success or failure', async () => {
    stubFetch(refreshed(), googleError('USER_DISABLED'));
    const session = makeSession(1_000);
    await getUpstreamIdToken(session);
    vi.setSystemTime(NOW + 3_600_000);
    await getUpstreamIdToken(session).catch(() => undefined);
    const text = loggedText(logs);
    expect(text).toContain('upstream-token: refresh failed (USER_DISABLED)');
    expect(text).not.toContain(REFRESH_TOKEN);
    expect(text).not.toContain(NEW_REFRESH_TOKEN);
    expect(text).not.toContain(NEW_ID_TOKEN);
  });

  it('sends the refresh token to the token endpoint and nowhere else', async () => {
    const fetchMock = stubFetch(refreshed());
    await getUpstreamIdToken(makeSession(1_000));
    for (const [url] of fetchMock.mock.calls as unknown as [string][]) {
      expect(url).not.toContain(REFRESH_TOKEN);
      expect(url).toMatch(/^https:\/\/securetoken\.googleapis\.com\//);
    }
  });

  it('keeps one lock map per process on globalThis', () => {
    expect(getRefreshLocks()).toBe(globalThis.__ebAdminRefreshLocks);
    expect(getRefreshLocks()).toBe(getRefreshLocks());
  });
});
