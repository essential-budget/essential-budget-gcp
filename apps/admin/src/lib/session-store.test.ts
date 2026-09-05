// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetForTesting,
  createSession,
  deleteSession,
  getSession,
  getSessionStore,
  SESSION_TTL_MS,
  updateSessionTokens,
} from './session-store';

const INPUT = {
  uid: 'uid-1',
  email: 'staff@example.com',
  idToken: 'id-token-1',
  refreshToken: 'refresh-token-1',
  idTokenExpiresAt: 1_800_000_000_000,
};

describe('session store', () => {
  beforeEach(() => {
    _resetForTesting();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-05T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    _resetForTesting();
  });

  it('creates a session with a 64-hex id, the input fields and createdAt = now', () => {
    const session = createSession(INPUT);
    expect(session.id).toMatch(/^[0-9a-f]{64}$/);
    expect(session).toEqual({
      ...INPUT,
      id: session.id,
      createdAt: Date.now(),
    });
    expect(getSessionStore().size).toBe(1);
  });

  it('gives every session a different id', () => {
    const ids = new Set(
      Array.from({ length: 20 }, () => createSession(INPUT).id),
    );
    expect(ids.size).toBe(20);
  });

  it('looks a session up by id and returns null for an unknown id', () => {
    const session = createSession(INPUT);
    expect(getSession(session.id)).toBe(session);
    expect(getSession('0'.repeat(64))).toBeNull();
    expect(getSession('')).toBeNull();
  });

  it('expires a session 8 hours after creation and removes it on lookup', () => {
    const session = createSession(INPUT);
    vi.advanceTimersByTime(SESSION_TTL_MS - 1);
    expect(getSession(session.id)).toBe(session);
    vi.advanceTimersByTime(1);
    expect(getSession(session.id)).toBeNull();
    expect(getSessionStore().has(session.id)).toBe(false);
  });

  it('sweeps expired sessions when a new one is created', () => {
    const old = createSession(INPUT);
    vi.advanceTimersByTime(SESSION_TTL_MS);
    const fresh = createSession(INPUT);
    expect(getSessionStore().has(old.id)).toBe(false);
    expect(getSessionStore().has(fresh.id)).toBe(true);
  });

  it('deletes a session and reports whether one existed', () => {
    const session = createSession(INPUT);
    expect(deleteSession(session.id)).toBe(true);
    expect(getSession(session.id)).toBeNull();
    expect(deleteSession(session.id)).toBe(false);
  });

  it('replaces the tokens of a live session and keeps its identity', () => {
    const session = createSession(INPUT);
    vi.advanceTimersByTime(1_000);
    const updated = updateSessionTokens(session.id, {
      idToken: 'id-token-2',
      refreshToken: 'refresh-token-2',
      idTokenExpiresAt: 1_800_000_003_600_000,
    });
    expect(updated).toEqual({
      ...session,
      idToken: 'id-token-2',
      refreshToken: 'refresh-token-2',
      idTokenExpiresAt: 1_800_000_003_600_000,
    });
    expect(getSession(session.id)).toBe(updated);
  });

  it('refuses to update an unknown or expired session', () => {
    const session = createSession(INPUT);
    const tokens = { idToken: 'x', refreshToken: 'y', idTokenExpiresAt: 1 };
    expect(updateSessionTokens('missing', tokens)).toBeNull();
    vi.advanceTimersByTime(SESSION_TTL_MS);
    expect(updateSessionTokens(session.id, tokens)).toBeNull();
    expect(getSessionStore().size).toBe(0);
  });

  it('keeps one map per process on globalThis', () => {
    expect(getSessionStore()).toBe(globalThis.__ebAdminSessions);
    expect(getSessionStore()).toBe(getSessionStore());
  });
});
