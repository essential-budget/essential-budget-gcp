import type { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';

// The session cookie (S4, R5): it carries only the opaque session id.
// `Secure` is deliberate even for http://localhost: Chrome and Firefox treat
// localhost as a secure context, so the cookie works there and can never be
// sent in clear over a LAN address (docs/admin/admin-app.md).

export const SESSION_COOKIE = '__admin_session';
export const SESSION_COOKIE_MAX_AGE_S = 28_800; // 8 hours, the store's TTL

export interface SessionCookieOptions {
  httpOnly: true;
  secure: true;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
}

/** Anything that can read the request's cookies: `await cookies()`. */
export type SessionCookieReader = Pick<
  Awaited<ReturnType<typeof cookies>>,
  'get'
>;
/** Anything that can write a response cookie: `response.cookies`. */
export type SessionCookieWriter = Pick<NextResponse['cookies'], 'set'>;

export function sessionCookieOptions(): SessionCookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE_S,
  };
}

/** The session id the request carries, or null. Never validates it. */
export function readSessionId(reader: SessionCookieReader): string | null {
  const value = reader.get(SESSION_COOKIE)?.value;
  return value ? value : null;
}

export function setSessionCookie(
  writer: SessionCookieWriter,
  id: string,
): void {
  writer.set(SESSION_COOKIE, id, sessionCookieOptions());
}

/** Clears with the same attributes, which is what a browser needs to match. */
export function clearSessionCookie(writer: SessionCookieWriter): void {
  writer.set(SESSION_COOKIE, '', { ...sessionCookieOptions(), maxAge: 0 });
}

/**
 * The same clearing cookie as a raw `Set-Cookie` value, for code that builds
 * a plain `Response` (the proxy handler). Attribute names and the lower-case
 * `SameSite=lax` follow Next's own serializer so the two forms are identical.
 */
export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=lax`;
}
