// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetForTesting, getServerEnv, isEmulatorMode } from './env';

const VALID = {
  FIREBASE_PROJECT_ID: 'eb-admin-test-project',
  ADMIN_ALLOWED_EMAILS: 'staff@example.com',
  ADMIN_API_BASE_URL: 'http://localhost:3000',
  ADMIN_API_KEY_SECRET: 'projects/p/secrets/ADMIN_API_KEY/versions/latest',
  NEXT_PUBLIC_FIREBASE_API_KEY: 'public-web-api-key-placeholder',
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
} as const;

function stubEnv(values: Partial<Record<keyof typeof VALID, string>>) {
  for (const key of Object.keys(VALID) as Array<keyof typeof VALID>) {
    const value = values[key];
    if (value === undefined) vi.stubEnv(key, undefined);
    else vi.stubEnv(key, value);
  }
}

describe('getServerEnv', () => {
  let info: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    _resetForTesting();
    info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    _resetForTesting();
  });

  it('does not read the environment at module load', async () => {
    stubEnv({});
    vi.resetModules();
    // Importing with an empty environment must not throw; only a call does.
    const fresh = await import('./env');
    expect(() => fresh.getServerEnv()).toThrow(/admin env/);
  });

  it('returns the validated contract and logs the mode exactly once', () => {
    stubEnv(VALID);
    const first = getServerEnv();
    expect(first).toEqual(VALID);
    expect(getServerEnv()).toBe(first);
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][0]).toContain('production');
  });

  it('caches the first read: later environment edits are not seen', () => {
    stubEnv(VALID);
    getServerEnv();
    vi.stubEnv('ADMIN_ALLOWED_EMAILS', 'other@example.com');
    expect(getServerEnv().ADMIN_ALLOWED_EMAILS).toBe('staff@example.com');
  });

  it('names every missing or malformed key in one error', () => {
    stubEnv({
      ...VALID,
      FIREBASE_PROJECT_ID: undefined,
      ADMIN_API_BASE_URL: 'not a url',
    });
    expect(() => getServerEnv()).toThrow(
      /FIREBASE_PROJECT_ID.*ADMIN_API_BASE_URL|ADMIN_API_BASE_URL.*FIREBASE_PROJECT_ID/,
    );
    expect(() => getServerEnv()).toThrow(/\.env\.local/);
  });

  it('defaults the allowlist to empty and the emulator flag to false', () => {
    stubEnv({
      ...VALID,
      ADMIN_ALLOWED_EMAILS: undefined,
      NEXT_PUBLIC_USE_FIREBASE_EMULATOR: undefined,
    });
    const env = getServerEnv();
    expect(env.ADMIN_ALLOWED_EMAILS).toBe('');
    expect(env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR).toBe('false');
    expect(isEmulatorMode()).toBe(false);
  });

  it('rejects an emulator flag that is neither true nor false', () => {
    stubEnv({ ...VALID, NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'yes' });
    expect(() => getServerEnv()).toThrow(/NEXT_PUBLIC_USE_FIREBASE_EMULATOR/);
  });

  it.each(['http://localhost:3000', 'http://127.0.0.1:3000'])(
    'enters emulator mode with the flag and a local backend (%s)',
    (base) => {
      stubEnv({
        ...VALID,
        NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'true',
        ADMIN_API_BASE_URL: base,
      });
      expect(isEmulatorMode()).toBe(true);
      expect(info.mock.calls[0][0]).toContain('emulator');
    },
  );

  it('fails closed: the emulator flag with a remote backend is a startup error', () => {
    stubEnv({
      ...VALID,
      NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'true',
      ADMIN_API_BASE_URL: 'https://api.example.com',
    });
    expect(() => getServerEnv()).toThrow(/localhost or 127\.0\.0\.1/);
    expect(() => isEmulatorMode()).toThrow();
    expect(info).not.toHaveBeenCalled();
  });
});
