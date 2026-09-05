import { readSessionId, type SessionCookieReader } from '@/lib/session-cookie';

// The optimistic guard's only input (slice plan C.2, review F6). `src/proxy.ts`
// runs before any route renders and, per Next's own note, may not rely on
// shared modules or globals, so it never opens the session store. It asks one
// question, answered from the request alone: does the request carry something
// that could be a session id? The real lookup (R7) stays in `requireSession()`,
// which every guarded layout and page calls.
//
// "Could be" is the id's exact shape, 32 random bytes as hex (session-store):
// a cookie with any other value can never match a stored session, so sending
// it on to the page would only end in the same redirect one render later.

const SESSION_ID_SHAPE = /^[0-9a-f]{64}$/;

/** True when the request carries a well-formed session id. Never validates it. */
export function hasSessionCookie(reader: SessionCookieReader): boolean {
  const id = readSessionId(reader);
  return id !== null && SESSION_ID_SHAPE.test(id);
}
