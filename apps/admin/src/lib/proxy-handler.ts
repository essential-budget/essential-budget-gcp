import { AdminKeyUnavailableError, getAdminKey } from '@/lib/admin-key';
import { getAllowlist, isAllowed } from '@/lib/allowlist';
import { getServerEnv } from '@/lib/env';
import { isProxiedPath, joinProxyPath } from '@/lib/proxy-paths';
import { crossSiteResponse, isSameOriginRequest } from '@/lib/same-origin';
import { clearSessionCookieHeader, readSessionId } from '@/lib/session-cookie';
import {
  deleteSession,
  getSession,
  type AdminSession,
} from '@/lib/session-store';
import { getUpstreamIdToken, UpstreamAuthError } from '@/lib/upstream-token';

// The proxy (R9, R10, S7; slice plan representation decision 4), as a plain
// function over `Request` so it is tested without Next. Order of checks, each
// answered without an upstream call: same-origin for any non-GET (403, branch
// review B1), session (401), allowlist (403, R6's per-request check), path
// (404), admin key (503), upstream token (401 on a refresh failure). The
// session-ending refusals (401 NO_SESSION, 403 NOT_ALLOWLISTED, the refresh
// 401) carry the clearing cookie R7 asks for, so a dead cookie does not
// linger. Then exactly one upstream call; its status, body bytes and
// `content-type` come back unchanged, its `set-cookie` never does, and a
// 401/403 is never retried or re-signed.

/** The only request headers that cross to the backend. Never `cookie`, `origin` or `host`. */
export const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'x-correlation-id',
] as const;

/** Methods whose (buffered) body is forwarded; the route exposes no others. */
const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Statuses a `Response` may not carry a body with. */
const BODYLESS_STATUSES = new Set([204, 205, 304]);

function fail(status: number, error: string, code: string): Response {
  return Response.json({ error, code }, { status });
}

/** A refusal that also ends the browser's session cookie (R7). */
function failAndClear(status: number, error: string, code: string): Response {
  return Response.json(
    { error, code },
    { status, headers: { 'set-cookie': clearSessionCookieHeader() } },
  );
}

/** The value of `name` in the request's `Cookie` header, or undefined. */
function requestCookie(request: Request, name: string) {
  const header = request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at === -1) continue;
    if (part.slice(0, at).trim() !== name) continue;
    return { name, value: part.slice(at + 1).trim() };
  }
  return undefined;
}

function sessionFromRequest(request: Request): AdminSession | null {
  const id = readSessionId({
    get: (name) =>
      requestCookie(request, typeof name === 'string' ? name : name.name),
  });
  return id ? getSession(id) : null;
}

function upstreamUrl(path: string, search: string): string {
  const base = getServerEnv().ADMIN_API_BASE_URL.replace(/\/+$/, '');
  return `${base}/${path}${search}`;
}

function outgoingHeaders(
  request: Request,
  idToken: string,
  adminKey: string,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('authorization', `Bearer ${idToken}`);
  headers.set('x-admin-key', adminKey);
  return headers;
}

async function outgoingBody(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!BODY_METHODS.has(request.method)) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  return bytes.byteLength > 0 ? bytes : null;
}

async function relay(upstream: Response): Promise<Response> {
  const headers = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType !== null) headers.set('content-type', contentType);
  const body = BODYLESS_STATUSES.has(upstream.status)
    ? null
    : await upstream.arrayBuffer();
  return new Response(body, { status: upstream.status, headers });
}

/**
 * `/proxy/<pathSegments>`: forwards the request to
 * `${ADMIN_API_BASE_URL}/<path><search>` with the session's ID token as the
 * bearer and the admin key, for an allowlisted signed-in session and an
 * allowlisted path only.
 */
export async function handleProxy(
  request: Request,
  pathSegments: readonly string[],
): Promise<Response> {
  if (request.method !== 'GET' && !isSameOriginRequest(request)) {
    return crossSiteResponse();
  }

  const session = sessionFromRequest(request);
  if (!session) return failAndClear(401, 'Not signed in', 'NO_SESSION');

  if (!isAllowed(session.email, getAllowlist())) {
    // Removed from the allowlist since sign-in: the session ends here too.
    deleteSession(session.id);
    return failAndClear(403, 'Not allowed', 'NOT_ALLOWLISTED');
  }

  const path = joinProxyPath(pathSegments);
  if (path === null || !isProxiedPath(path)) {
    return fail(404, 'Not proxied', 'NOT_PROXIED');
  }

  let adminKey: string;
  try {
    adminKey = await getAdminKey();
  } catch (error) {
    if (error instanceof AdminKeyUnavailableError) {
      return fail(503, 'Admin key unavailable', error.code);
    }
    throw error;
  }

  let idToken: string;
  try {
    idToken = await getUpstreamIdToken(session);
  } catch (error) {
    if (error instanceof UpstreamAuthError) {
      // The refresh failure already deleted the session.
      return failAndClear(401, 'Not signed in', error.code);
    }
    throw error;
  }

  const body = await outgoingBody(request);
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl(path, new URL(request.url).search), {
      method: request.method,
      headers: outgoingHeaders(request, idToken, adminKey),
      body,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch (error) {
    console.warn(
      `proxy: upstream unreachable for ${request.method} ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return fail(502, 'Upstream unreachable', 'UPSTREAM_UNREACHABLE');
  }
  return relay(upstream);
}
