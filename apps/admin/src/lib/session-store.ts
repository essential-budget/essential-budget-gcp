import { randomBytes } from 'node:crypto';

// The in-memory session store (S4, slice plan representation decision 1).
// One `Map` per process on `globalThis`, so the `/session` and `/proxy`
// route bundles and the server layout share it under `next dev` and
// `next start`. A restart drops every session by design (R7).

export interface AdminSession {
  /** 32 random bytes as hex; the only thing the cookie carries. */
  id: string;
  uid: string;
  email: string;
  idToken: string;
  /** Held in process memory only; sent nowhere but Google's token endpoint (R8). */
  refreshToken: string;
  /** ms epoch of the ID token's `exp`. */
  idTokenExpiresAt: number;
  /** ms epoch. */
  createdAt: number;
}

export type SessionTokens = Pick<
  AdminSession,
  'idToken' | 'refreshToken' | 'idTokenExpiresAt'
>;

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

declare global {
  var __ebAdminSessions: Map<string, AdminSession> | undefined;
}

export function getSessionStore(): Map<string, AdminSession> {
  return (globalThis.__ebAdminSessions ??= new Map());
}

function isExpired(session: AdminSession, now: number): boolean {
  return now >= session.createdAt + SESSION_TTL_MS;
}

function sweep(store: Map<string, AdminSession>, now: number): void {
  for (const [id, session] of store) {
    if (isExpired(session, now)) store.delete(id);
  }
}

export function createSession(
  input: Omit<AdminSession, 'id' | 'createdAt'>,
): AdminSession {
  const store = getSessionStore();
  const now = Date.now();
  sweep(store, now);
  const session: AdminSession = {
    ...input,
    id: randomBytes(32).toString('hex'),
    createdAt: now,
  };
  store.set(session.id, session);
  return session;
}

/** The live session for `id`, or null when unknown or older than 8 hours. */
export function getSession(id: string): AdminSession | null {
  const store = getSessionStore();
  const session = store.get(id);
  if (!session) return null;
  if (isExpired(session, Date.now())) {
    store.delete(id);
    return null;
  }
  return session;
}

/** True when a session was removed. */
export function deleteSession(id: string): boolean {
  return getSessionStore().delete(id);
}

/** Replaces the tokens of a live session; null when there is none. */
export function updateSessionTokens(
  id: string,
  tokens: SessionTokens,
): AdminSession | null {
  const session = getSession(id);
  if (!session) return null;
  const updated: AdminSession = { ...session, ...tokens };
  getSessionStore().set(id, updated);
  return updated;
}

export function _resetForTesting(): void {
  getSessionStore().clear();
}
