// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  clearSessionCookie,
  readSessionId,
  SESSION_COOKIE,
  SESSION_COOKIE_MAX_AGE_S,
  sessionCookieOptions,
  setSessionCookie,
} from './session-cookie';

const EXPECTED_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
  maxAge: 28_800,
};

describe('session cookie', () => {
  it('is named __admin_session and lives 8 hours', () => {
    expect(SESSION_COOKIE).toBe('__admin_session');
    expect(SESSION_COOKIE_MAX_AGE_S).toBe(8 * 60 * 60);
  });

  it('carries exactly HttpOnly, Secure, SameSite=Lax, Path=/ and the max age', () => {
    expect(sessionCookieOptions()).toEqual(EXPECTED_OPTIONS);
  });

  it('sets the id with those attributes', () => {
    const set = vi.fn();
    setSessionCookie({ set }, 'abc');
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(SESSION_COOKIE, 'abc', EXPECTED_OPTIONS);
  });

  it('clears with the same attributes and a zero max age', () => {
    const set = vi.fn();
    clearSessionCookie({ set });
    expect(set).toHaveBeenCalledWith(SESSION_COOKIE, '', {
      ...EXPECTED_OPTIONS,
      maxAge: 0,
    });
  });

  it('reads the id from the request cookies without validating it', () => {
    const get = vi.fn((name: string) =>
      name === SESSION_COOKIE ? { name, value: 'abc' } : undefined,
    );
    expect(readSessionId({ get })).toBe('abc');
    expect(get).toHaveBeenCalledWith(SESSION_COOKIE);
    expect(readSessionId({ get: () => undefined })).toBeNull();
    expect(
      readSessionId({ get: () => ({ name: SESSION_COOKIE, value: '' }) }),
    ).toBeNull();
  });
});
