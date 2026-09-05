// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { hasSessionCookie } from './session-cookie-presence';
import { _resetForTesting, createSession } from './session-store';
import { sessionCookieReader } from './test-support/cookie-reader';

describe('hasSessionCookie', () => {
  afterEach(() => _resetForTesting());

  it('is true for the id the store actually mints', () => {
    const session = createSession({
      uid: 'uid-1',
      email: 'staff@example.com',
      idToken: 'id',
      refreshToken: 'refresh',
      idTokenExpiresAt: 1_800_000_000_000,
    });
    expect(hasSessionCookie(sessionCookieReader(session.id))).toBe(true);
  });

  it('is true for any well-formed id, without looking it up', () => {
    // Presence is not identity: an unknown id still passes here and is
    // refused by requireSession() at render time.
    expect(hasSessionCookie(sessionCookieReader('f'.repeat(64)))).toBe(true);
  });

  it.each([
    ['no cookie', undefined],
    ['an empty value (the clearing cookie)', ''],
    ['too short', 'abc'],
    ['too long', 'a'.repeat(65)],
    ['upper-case hex', 'A'.repeat(64)],
    ['non-hex characters', 'g'.repeat(64)],
    ['a value with a slash', `${'a'.repeat(63)}/`],
  ])('is false for %s', (_label, value) => {
    expect(hasSessionCookie(sessionCookieReader(value))).toBe(false);
  });

  it('reads only the session cookie', () => {
    const other = {
      get: (name: string | { name: string }) =>
        (typeof name === 'string' ? name : name.name) === 'other'
          ? { name: 'other', value: 'a'.repeat(64) }
          : undefined,
    };
    expect(hasSessionCookie(other)).toBe(false);
  });
});
