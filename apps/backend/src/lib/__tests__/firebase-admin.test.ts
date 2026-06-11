import { describe, test, expect, spyOn, afterEach } from 'bun:test';
import { adminAuth, verifyAuth } from '../firebase-admin';

/**
 * H1 regression — the unsafe dev token-decode branch is gone.
 *
 * test-preload.ts sets NODE_ENV=development. BEFORE the fix, that mode made
 * verifyAuth() trust token claims after a local base64 decode, WITHOUT calling
 * Firebase's signature verification — a total account-impersonation bypass.
 * These tests assert that even in development mode, no token is ever accepted
 * unless adminAuth.verifyIdToken() validates it.
 */
describe('verifyAuth — H1: no unverified-decode path', () => {
  afterEach(() => {
    // Restore the env we toggle so other test files see a clean slate.
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    delete process.env.USE_FIREBASE_EMULATOR;
    delete process.env.IS_TEST_ENVIRONMENT;
  });

  test('runs in development mode (the previously-unsafe condition)', () => {
    // If this ever changes, the regression below is no longer exercising the
    // exact mode that used to bypass verification.
    expect(process.env.NODE_ENV).toBe('development');
  });

  test('a forged JWT is rejected via verifyIdToken, not decoded locally', async () => {
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    delete process.env.USE_FIREBASE_EMULATOR;

    const spy = spyOn(adminAuth, 'verifyIdToken').mockRejectedValue(
      new Error('Firebase ID token has invalid signature'),
    );

    // Structurally valid but forged: header.payload.signature with attacker claims.
    const forged = [
      Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
        'base64url',
      ),
      Buffer.from(
        JSON.stringify({ sub: 'attacker-uid', email: 'attacker@evil.com' }),
      ).toString('base64url'),
      'forgedsignature',
    ].join('.');

    await expect(verifyAuth(forged)).rejects.toThrow();

    // The decisive assertion: the token went through real signature verification
    // (in dev mode the old code would have returned attacker claims without this).
    expect(spy).toHaveBeenCalledTimes(1);
    // No checkRevoked argument: revocation enforcement moved to the
    // users.disabled_at check in requireAuth (migration 070). Passing it
    // again would reintroduce a remote Google call on every request.
    expect(spy).toHaveBeenCalledWith(forged);

    spy.mockRestore();
  });

  test('a token that passes verifyIdToken returns the verified claims', async () => {
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    delete process.env.USE_FIREBASE_EMULATOR;

    const verified = {
      uid: 'real-uid',
      email: 'real@user.com',
    } as Awaited<ReturnType<typeof adminAuth.verifyIdToken>>;
    const spy = spyOn(adminAuth, 'verifyIdToken').mockResolvedValue(verified);

    const result = await verifyAuth('some.real.token');

    expect(result).toEqual(verified);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  test('emulator/test-token path still works under USE_EMULATOR && IS_TEST_ENVIRONMENT', async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';
    process.env.USE_FIREBASE_EMULATOR = 'true';
    process.env.IS_TEST_ENVIRONMENT = 'true';

    const spy = spyOn(adminAuth, 'verifyIdToken');

    const result = await verifyAuth('test-user-123');

    expect(result.uid).toBe('test-user-123');
    // The mock-token shortcut must NOT hit Firebase verification.
    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
  });

  test('in emulator+test mode, a non-mock token is still really verified', async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';
    process.env.USE_FIREBASE_EMULATOR = 'true';
    process.env.IS_TEST_ENVIRONMENT = 'true';

    const spy = spyOn(adminAuth, 'verifyIdToken').mockRejectedValue(
      new Error('invalid token'),
    );

    // Does not start with "test-", so the mock shortcut does not apply.
    await expect(verifyAuth('not-a-mock.token.here')).rejects.toThrow();
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });
});
