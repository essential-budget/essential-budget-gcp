// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cookies } = vi.hoisted(() => ({ cookies: vi.fn() }));
vi.mock('next/headers', () => ({ cookies }));

import { SESSION_COOKIE } from '@/lib/session-cookie';
import { parseSetCookie } from '@/lib/test-support/set-cookie';
import {
  _resetForTesting,
  createSession,
  getSession,
  getSessionStore,
} from '@/lib/session-store';
import { POST } from './route';

// The clearing cookie: same name and attributes as the session cookie, empty
// value, zero max age (that is what a browser needs to match and drop it).
function expectClearingCookie(response: Response) {
  const cookie = parseSetCookie(response.headers.get('set-cookie')!);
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

function withCookie(value: string | undefined) {
  cookies.mockResolvedValue({
    get: (name: string) =>
      name === SESSION_COOKIE && value !== undefined
        ? { name, value }
        : undefined,
  });
}

function signOutRequest(headers: Record<string, string> = {}) {
  return new Request('http://127.0.0.1:3100/sign-out', {
    method: 'POST',
    headers,
  });
}

describe('POST /sign-out', () => {
  beforeEach(() => _resetForTesting());

  it('refuses a cross-site POST: 403 CROSS_SITE, session kept, cookie untouched (branch review B1)', async () => {
    const session = createSession({
      uid: 'uid-1',
      email: 'staff@example.com',
      idToken: 'id',
      refreshToken: 'refresh',
      idTokenExpiresAt: 1,
    });
    withCookie(session.id);
    const response = await POST(
      signOutRequest({ 'sec-fetch-site': 'cross-site' }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: expect.any(String),
      code: 'CROSS_SITE',
    });
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(getSession(session.id)).toBe(session);
  });
  afterEach(() => {
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('deletes the session, clears the cookie and answers 204 with no body', async () => {
    const session = createSession({
      uid: 'uid-1',
      email: 'staff@example.com',
      idToken: 'id',
      refreshToken: 'refresh',
      idTokenExpiresAt: 1,
    });
    withCookie(session.id);

    const response = await POST(signOutRequest());
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expectClearingCookie(response);
    // The next request with the old id finds nothing (R7).
    expect(getSession(session.id)).toBeNull();
    expect(getSessionStore().size).toBe(0);
  });

  it('is idempotent: no cookie still answers 204 and clears', async () => {
    withCookie(undefined);
    const response = await POST(signOutRequest());
    expect(response.status).toBe(204);
    expectClearingCookie(response);
  });

  it('leaves other sessions alone when the id is unknown', async () => {
    createSession({
      uid: 'uid-1',
      email: 'staff@example.com',
      idToken: 'id',
      refreshToken: 'refresh',
      idTokenExpiresAt: 1,
    });
    withCookie('0'.repeat(64));
    const response = await POST(signOutRequest());
    expect(response.status).toBe(204);
    expect(getSessionStore().size).toBe(1);
  });
});
