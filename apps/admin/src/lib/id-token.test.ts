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
import { errors as joseErrors } from 'jose';
import {
  generateTestKeys,
  mintToken,
  mintUnsignedToken,
  nowSeconds,
  TEST_KID,
  TEST_PROJECT_ID,
  validClaims,
  type TestKeys,
} from './test-support/mint-id-token';

// The key set is the one dependency mocked here: its own test exercises the
// real x509 fetch + import. Everything else (jose signatures, claim checks)
// runs for real against a key pair generated for this run.
const { getGoogleKey } = vi.hoisted(() => ({ getGoogleKey: vi.fn() }));
vi.mock('@/lib/google-keys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/google-keys')>()),
  getGoogleKey,
}));

import { _resetForTesting as resetEnv } from './env';
import { UnknownKeyError } from './google-keys';
import { IdTokenError, verifyIdToken } from './id-token';

let keys: TestKeys;
let wrongKeys: TestKeys;

function stubEnv(emulator: boolean) {
  vi.stubEnv('FIREBASE_PROJECT_ID', TEST_PROJECT_ID);
  vi.stubEnv('ADMIN_ALLOWED_EMAILS', 'staff@example.com');
  vi.stubEnv('ADMIN_API_BASE_URL', 'http://localhost:3000');
  vi.stubEnv('ADMIN_API_KEY_SECRET', 'projects/p/secrets/s/versions/latest');
  vi.stubEnv('NEXT_PUBLIC_FIREBASE_API_KEY', 'public-web-api-key-placeholder');
  vi.stubEnv('NEXT_PUBLIC_USE_FIREBASE_EMULATOR', emulator ? 'true' : 'false');
}

async function expectCode(
  promise: Promise<unknown>,
  code: IdTokenError['code'],
) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(IdTokenError);
  expect((error as IdTokenError).code).toBe(code);
}

beforeAll(async () => {
  keys = await generateTestKeys();
  wrongKeys = await generateTestKeys();
});

beforeEach(() => {
  resetEnv();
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
});

describe('verifyIdToken in production mode', () => {
  beforeEach(() => stubEnv(false));

  it('accepts a fresh RS256 token for the project and returns uid, email and expiry', async () => {
    const claims = validClaims();
    const result = await verifyIdToken(
      await mintToken(keys.privateKey, claims),
    );
    expect(result).toEqual({
      uid: 'uid-123',
      email: 'Staff@Example.com',
      expiresAt: (claims.exp as number) * 1000,
    });
    expect(getGoogleKey).toHaveBeenCalledWith(TEST_KID);
  });

  it('accepts iat slightly ahead of the clock and auth_time within 5 minutes', async () => {
    const now = nowSeconds();
    await expect(
      verifyIdToken(
        await mintToken(
          keys.privateKey,
          validClaims({ iat: now + 30, auth_time: now - 290 }),
        ),
      ),
    ).resolves.toMatchObject({ uid: 'uid-123' });
  });

  it.each<[string, Record<string, unknown>, IdTokenError['code']]>([
    ['wrong aud', { aud: 'other-project' }, 'BAD_CLAIMS'],
    [
      'wrong iss',
      { iss: 'https://securetoken.google.com/other' },
      'BAD_CLAIMS',
    ],
    ['expired', { exp: nowSeconds() - 1 }, 'BAD_CLAIMS'],
    ['missing email', { email: undefined }, 'BAD_CLAIMS'],
    ['missing auth_time', { auth_time: undefined }, 'BAD_CLAIMS'],
    ['empty sub', { sub: '' }, 'BAD_CLAIMS'],
    [
      'auth_time in the future',
      { auth_time: nowSeconds() + 120 },
      'BAD_CLAIMS',
    ],
    [
      'auth_time 6 minutes old',
      { auth_time: nowSeconds() - 360 },
      'STALE_AUTH_TIME',
    ],
    ['iat 5 minutes in the future', { iat: nowSeconds() + 300 }, 'FUTURE_IAT'],
    ['email_verified false', { email_verified: false }, 'EMAIL_UNVERIFIED'],
    [
      'email_verified missing',
      { email_verified: undefined },
      'EMAIL_UNVERIFIED',
    ],
  ])('rejects %s with %s', async (_name, overrides, code) => {
    const token = await mintToken(keys.privateKey, validClaims(overrides));
    await expectCode(verifyIdToken(token), code);
  });

  it('rejects an unsigned alg: none token', async () => {
    await expectCode(
      verifyIdToken(mintUnsignedToken(validClaims())),
      'BAD_SIGNATURE',
    );
  });

  it('rejects a token signed by another key (bad signature)', async () => {
    const token = await mintToken(wrongKeys.privateKey, validClaims());
    await expectCode(verifyIdToken(token), 'BAD_SIGNATURE');
  });

  it('rejects a tampered payload', async () => {
    const token = await mintToken(keys.privateKey, validClaims());
    const [header, , signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify(validClaims({ email: 'attacker@example.com' })),
    ).toString('base64url');
    await expectCode(
      verifyIdToken(`${header}.${forged}.${signature}`),
      'BAD_SIGNATURE',
    );
  });

  it('rejects an unknown kid and a header without kid', async () => {
    await expectCode(
      verifyIdToken(
        await mintToken(keys.privateKey, validClaims(), { kid: 'unknown' }),
      ),
      'BAD_SIGNATURE',
    );
    await expectCode(
      verifyIdToken(
        await mintToken(keys.privateKey, validClaims(), { kid: null }),
      ),
      'BAD_SIGNATURE',
    );
  });

  it('rejects garbage', async () => {
    await expectCode(verifyIdToken('not.a.jwt'), 'BAD_SIGNATURE');
    await expectCode(verifyIdToken(''), 'BAD_SIGNATURE');
  });

  it('does not turn a key-set outage into a token verdict', async () => {
    const outage = new Error('google keys: HTTP 503');
    getGoogleKey.mockRejectedValue(outage);
    const token = await mintToken(keys.privateKey, validClaims());
    await expect(verifyIdToken(token)).rejects.toBe(outage);
  });

  it('rethrows an unexpected non-jose error from jose', async () => {
    // A key object jose cannot use raises a TypeError, not a JOSEError.
    getGoogleKey.mockResolvedValue({} as CryptoKey);
    const token = await mintToken(keys.privateKey, validClaims());
    const error = await verifyIdToken(token).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).not.toBeInstanceOf(IdTokenError);
    expect(error).not.toBeInstanceOf(joseErrors.JOSEError);
    expect(error).toBeInstanceOf(Error);
  });
});

describe('verifyIdToken in emulator mode', () => {
  beforeEach(() => stubEnv(true));

  it('accepts an unsigned emulator token with the same claim checks and never fetches keys', async () => {
    const claims = validClaims();
    const result = await verifyIdToken(mintUnsignedToken(claims));
    expect(result).toEqual({
      uid: 'uid-123',
      email: 'Staff@Example.com',
      expiresAt: (claims.exp as number) * 1000,
    });
    expect(getGoogleKey).not.toHaveBeenCalled();
  });

  it('accepts an aud array that includes the project', async () => {
    const token = mintUnsignedToken(
      validClaims({ aud: ['x', TEST_PROJECT_ID] }),
    );
    await expect(verifyIdToken(token)).resolves.toMatchObject({
      uid: 'uid-123',
    });
  });

  it.each<[string, Record<string, unknown>, IdTokenError['code']]>([
    ['wrong aud', { aud: 'other-project' }, 'BAD_CLAIMS'],
    [
      'wrong iss',
      { iss: 'https://securetoken.google.com/other' },
      'BAD_CLAIMS',
    ],
    ['expired', { exp: nowSeconds() - 1 }, 'BAD_CLAIMS'],
    ['non-numeric exp', { exp: 'soon' }, 'BAD_CLAIMS'],
    ['missing sub', { sub: undefined }, 'BAD_CLAIMS'],
    ['missing iat', { iat: undefined }, 'BAD_CLAIMS'],
    ['non-numeric iat', { iat: 'now' }, 'BAD_CLAIMS'],
    ['non-numeric auth_time', { auth_time: 'now' }, 'BAD_CLAIMS'],
    ['empty email', { email: '' }, 'BAD_CLAIMS'],
    ['non-string email', { email: 42 }, 'BAD_CLAIMS'],
    [
      'auth_time 6 minutes old',
      { auth_time: nowSeconds() - 360 },
      'STALE_AUTH_TIME',
    ],
    ['iat 5 minutes in the future', { iat: nowSeconds() + 300 }, 'FUTURE_IAT'],
    ['email_verified false', { email_verified: false }, 'EMAIL_UNVERIFIED'],
  ])('rejects %s with %s', async (_name, overrides, code) => {
    await expectCode(
      verifyIdToken(mintUnsignedToken(validClaims(overrides))),
      code,
    );
  });

  it('rejects garbage as BAD_CLAIMS', async () => {
    await expectCode(verifyIdToken('nope'), 'BAD_CLAIMS');
  });
});
