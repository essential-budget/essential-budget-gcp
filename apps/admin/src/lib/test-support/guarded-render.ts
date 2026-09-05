import type { Mock } from 'vitest';
import { createSession, type AdminSession } from '@/lib/session-store';
import { sessionCookieReader } from '@/lib/test-support/cookie-reader';

// Test support for the guarded server components (the (app) layout and its
// pages). Each test file mocks `next/headers` and `next/navigation` itself
// (vi.mock is hoisted per file); these helpers drive those mocks the same way
// in every file, so the guard is exercised for real: a session in the store
// and a cookie naming it, or no cookie at all.

export const TEST_SESSION_INPUT = {
  uid: 'uid-1',
  email: 'staff@example.com',
  idToken: 'id-token-1',
  refreshToken: 'refresh-token-1',
  idTokenExpiresAt: 1_800_000_000_000,
};

/** Creates a live session and points the mocked `cookies()` at it. */
export function signedIn(cookies: Mock): AdminSession {
  const session = createSession(TEST_SESSION_INPUT);
  cookies.mockResolvedValue(sessionCookieReader(session.id));
  return session;
}

/** Points the mocked `cookies()` at a request with no session cookie. */
export function signedOut(cookies: Mock): void {
  cookies.mockResolvedValue(sessionCookieReader(undefined));
}
