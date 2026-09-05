// @vitest-environment node
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  generateTestKeys,
  mintToken,
  mintUnsignedToken,
  nowSeconds,
  TEST_KID,
  TEST_PROJECT_ID,
  validClaims,
  type TestKeys,
} from '@/lib/test-support/mint-id-token';
import { parseSetCookie } from '@/lib/test-support/set-cookie';

// R5/R6 evidence, at the route: real jose against a per-run key pair; only
// the Google key fetch is replaced (its own test covers the real one).
const { getGoogleKey } = vi.hoisted(() => ({ getGoogleKey: vi.fn() }));
vi.mock('@/lib/google-keys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/google-keys')>()),
  getGoogleKey,
}));

import { _resetForTesting as resetEnv } from '@/lib/env';
import { UnknownKeyError } from '@/lib/google-keys';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import {
  _resetForTesting as resetSessions,
  getSessionStore,
} from '@/lib/session-store';
import { POST } from './route';

let keys: TestKeys;

function stubEnv(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    FIREBASE_PROJECT_ID: TEST_PROJECT_ID,
    ADMIN_ALLOWED_EMAILS: 'staff@example.com',
    ADMIN_API_BASE_URL: 'http://localhost:3000',
    ADMIN_API_KEY_SECRET: 'projects/p/secrets/s/versions/latest',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'public-web-api-key-placeholder',
    NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

function post(body: unknown): Promise<Response> {
  return POST(
    new Request('http://127.0.0.1:3100/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

async function signIn(
  claimOverrides: Record<string, unknown> = {},
  kid?: string | null,
) {
  const idToken = await mintToken(
    keys.privateKey,
    validClaims(claimOverrides),
    {
      kid: kid === undefined ? TEST_KID : kid,
    },
  );
  return post({ idToken, refreshToken: 'refresh-token-1' });
}

async function expectRejected(
  response: Response,
  status: number,
  code: string,
) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: expect.any(String), code });
  expect(response.headers.get('set-cookie')).toBeNull();
  expect(getSessionStore().size).toBe(0);
}

beforeAll(async () => {
  keys = await generateTestKeys();
});

beforeEach(() => {
  resetEnv();
  resetSessions();
  stubEnv();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  getGoogleKey.mockImplementation(async (kid: string) => {
    if (kid === TEST_KID) return keys.publicKey;
    throw new UnknownKeyError(kid);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  getGoogleKey.mockReset();
  resetEnv();
  resetSessions();
});

describe('POST /session: same-origin gate (branch review B1)', () => {
  async function postFrom(headers: Record<string, string>) {
    const idToken = await mintToken(keys.privateKey, validClaims(), {
      kid: TEST_KID,
    });
    return POST(
      new Request('http://127.0.0.1:3100/session', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', ...headers },
        body: JSON.stringify({ idToken, refreshToken: 'refresh-token-1' }),
      }),
    );
  }

  it('refuses a cross-site POST with a valid token: 403 CROSS_SITE, no cookie, no session', async () => {
    await expectRejected(
      await postFrom({
        'sec-fetch-site': 'cross-site',
        origin: 'https://evil.example',
      }),
      403,
      'CROSS_SITE',
    );
  });

  it('refuses a POST whose Origin is another site when Sec-Fetch-Site is absent', async () => {
    await expectRejected(
      await postFrom({ origin: 'https://evil.example' }),
      403,
      'CROSS_SITE',
    );
  });

  it('accepts a same-origin POST (Sec-Fetch-Site same-origin)', async () => {
    const response = await postFrom({ 'sec-fetch-site': 'same-origin' });
    expect(response.status).toBe(204);
    expect(getSessionStore().size).toBe(1);
  });
});

describe('POST /session', () => {
  it('answers 204, sets exactly the session cookie, and stores one session', async () => {
    const claims = validClaims();
    const idToken = await mintToken(keys.privateKey, claims);
    const response = await post({ idToken, refreshToken: 'refresh-token-1' });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');

    const sessions = [...getSessionStore().values()];
    expect(sessions).toHaveLength(1);
    const [session] = sessions;
    expect(session).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      uid: 'uid-123',
      email: 'Staff@Example.com',
      idToken,
      refreshToken: 'refresh-token-1',
      idTokenExpiresAt: (claims.exp as number) * 1000,
      createdAt: expect.any(Number),
    });

    // The serialized header, attribute for attribute (R5). Next derives an
    // `Expires` from `Max-Age`; it must agree with the 8-hour max age.
    const cookie = parseSetCookie(response.headers.get('set-cookie')!);
    expect(cookie.name).toBe(SESSION_COOKIE);
    expect(cookie.value).toBe(session.id);
    expect(cookie.attributes).toEqual({
      path: '/',
      'max-age': '28800',
      httponly: true,
      secure: true,
      samesite: 'lax',
      expires: expect.any(String),
    });
    const expires = Date.parse(cookie.attributes.expires as string);
    expect(Math.abs(expires - (Date.now() + 28_800_000))).toBeLessThan(5_000);
  });

  it('matches the allowlist case- and whitespace-insensitively', async () => {
    stubEnv({
      ADMIN_ALLOWED_EMAILS: '  STAFF@example.COM , other@example.com',
    });
    const response = await signIn({ email: 'staff@EXAMPLE.com' });
    expect(response.status).toBe(204);
    expect(getSessionStore().size).toBe(1);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['wrong aud', { aud: 'other-project' }, 'BAD_CLAIMS'],
    [
      'wrong iss',
      { iss: 'https://securetoken.google.com/other' },
      'BAD_CLAIMS',
    ],
    ['expired', { exp: nowSeconds() - 1 }, 'BAD_CLAIMS'],
    [
      'auth_time 6 minutes old',
      { auth_time: nowSeconds() - 360 },
      'STALE_AUTH_TIME',
    ],
    ['iat 5 minutes in the future', { iat: nowSeconds() + 300 }, 'FUTURE_IAT'],
    ['email_verified false', { email_verified: false }, 'EMAIL_UNVERIFIED'],
  ])(
    'rejects %s: 401 %s, no Set-Cookie, no session',
    async (_name, overrides, code) => {
      await expectRejected(await signIn(overrides), 401, code);
    },
  );

  it('rejects an unknown kid: 401 BAD_SIGNATURE', async () => {
    await expectRejected(await signIn({}, 'rotated-kid'), 401, 'BAD_SIGNATURE');
  });

  it('rejects a bad signature: 401 BAD_SIGNATURE', async () => {
    const other = await generateTestKeys();
    const idToken = await mintToken(other.privateKey, validClaims());
    await expectRejected(
      await post({ idToken, refreshToken: 'refresh-token-1' }),
      401,
      'BAD_SIGNATURE',
    );
  });

  it('rejects an unsigned alg: none token in production mode', async () => {
    await expectRejected(
      await post({
        idToken: mintUnsignedToken(validClaims()),
        refreshToken: 'r',
      }),
      401,
      'BAD_SIGNATURE',
    );
  });

  it('rejects an unlisted verified email: 403 NOT_ALLOWLISTED', async () => {
    await expectRejected(
      await signIn({ email: 'intruder@example.com' }),
      403,
      'NOT_ALLOWLISTED',
    );
  });

  it('rejects everyone when the allowlist is empty (fail closed)', async () => {
    stubEnv({ ADMIN_ALLOWED_EMAILS: '' });
    await expectRejected(await signIn(), 403, 'NOT_ALLOWLISTED');
  });

  it.each([
    ['not JSON', 'not json'],
    ['missing refreshToken', { idToken: 'x' }],
    ['empty idToken', { idToken: '', refreshToken: 'r' }],
    ['wrong types', { idToken: 1, refreshToken: 2 }],
  ])('rejects a malformed body (%s): 400 BAD_REQUEST', async (_name, body) => {
    await expectRejected(await post(body), 400, 'BAD_REQUEST');
    expect(getGoogleKey).not.toHaveBeenCalled();
  });

  it('answers 401 VERIFY_FAILED when the key set cannot be fetched, logging the reason but never the token', async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    getGoogleKey.mockRejectedValue(new Error('google keys: HTTP 503'));
    const idToken = await mintToken(keys.privateKey, validClaims());
    await expectRejected(
      await post({ idToken, refreshToken: 'refresh-token-1' }),
      401,
      'VERIFY_FAILED',
    );
    expect(error).toHaveBeenCalledTimes(1);
    const logged = error.mock.calls[0].map(String).join(' ');
    expect(logged).toContain('HTTP 503');
    expect(logged).not.toContain(idToken);
    expect(logged).not.toContain('refresh-token-1');
  });

  it('accepts an emulator token only in emulator mode', async () => {
    stubEnv({ NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'true' });
    const response = await post({
      idToken: mintUnsignedToken(validClaims()),
      refreshToken: 'refresh-token-1',
    });
    expect(response.status).toBe(204);
    expect(getGoogleKey).not.toHaveBeenCalled();
    expect(getSessionStore().size).toBe(1);
  });
});
