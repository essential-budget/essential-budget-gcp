// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cookies, redirect } = vi.hoisted(() => ({
  cookies: vi.fn(),
  redirect: vi.fn((href: string) => {
    // Next's redirect() never returns; it throws a control-flow error.
    throw new Error(`NEXT_REDIRECT:${href}`);
  }),
}));
vi.mock('next/headers', () => ({ cookies }));
vi.mock('next/navigation', () => ({ redirect }));

import { getCurrentSession, requireSession } from './auth-guard';
import { SESSION_COOKIE } from './session-cookie';
import {
  _resetForTesting,
  createSession,
  SESSION_TTL_MS,
} from './session-store';

const INPUT = {
  uid: 'uid-1',
  email: 'staff@example.com',
  idToken: 'id-token-1',
  refreshToken: 'refresh-token-1',
  idTokenExpiresAt: 1_800_000_000_000,
};

function withCookie(value: string | undefined) {
  cookies.mockResolvedValue({
    get: (name: string) =>
      name === SESSION_COOKIE && value !== undefined
        ? { name, value }
        : undefined,
  });
}

describe('auth guard', () => {
  beforeEach(() => {
    _resetForTesting();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-05T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    _resetForTesting();
  });

  it('returns the live session the cookie names', async () => {
    const session = createSession(INPUT);
    withCookie(session.id);
    expect(await getCurrentSession()).toBe(session);
    expect(await requireSession()).toBe(session);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('returns null without a cookie', async () => {
    withCookie(undefined);
    expect(await getCurrentSession()).toBeNull();
  });

  it('returns null for an unknown id: the cookie value is not identity', async () => {
    createSession(INPUT);
    withCookie('f'.repeat(64));
    expect(await getCurrentSession()).toBeNull();
  });

  it('returns null once the session is 8 hours old', async () => {
    const session = createSession(INPUT);
    withCookie(session.id);
    vi.advanceTimersByTime(SESSION_TTL_MS);
    expect(await getCurrentSession()).toBeNull();
  });

  it('returns null when the cookie store cannot be read', async () => {
    cookies.mockRejectedValue(new Error('no request scope'));
    expect(await getCurrentSession()).toBeNull();
  });

  it('requireSession redirects to /sign-in when there is no session', async () => {
    withCookie(undefined);
    await expect(requireSession()).rejects.toThrow('NEXT_REDIRECT:/sign-in');
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/sign-in');
  });
});
