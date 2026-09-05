import { getServerEnv, isEmulatorMode } from '@/lib/env';
import {
  deleteSession,
  getSession,
  updateSessionTokens,
  type AdminSession,
} from '@/lib/session-store';

// The upstream identity (R8): the session's own Firebase ID token, refreshed
// through Google's Secure Token endpoint when fewer than five minutes remain.
// One refresh per session at a time (a single-flight map on `globalThis`, the
// slice plan's representation decision 3), so concurrent proxied calls share
// it. Any refresh failure drops the session and surfaces as a 401 (S9).
//
// The refresh token exists only in the session record: it is sent to the
// token endpoint and nowhere else, and no log line here carries it.

/** Refresh when the ID token has less than this long to live. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const PRODUCTION_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';
// The Auth emulator serves the same endpoint under its own host (read from
// the installed SDK's `_emulatorUrl`; the browser half, `firebase-client.ts`,
// connects to the same `http://127.0.0.1:9099`).
const EMULATOR_TOKEN_URL =
  'http://127.0.0.1:9099/securetoken.googleapis.com/v1/token';

/** The Google error strings the endpoint documents; anything else is generic. */
const GOOGLE_ERROR_CODE = /^[A-Z][A-Z0-9_]*$/;

export class UpstreamAuthError extends Error {
  constructor(
    /** A Google error string (`USER_DISABLED`, ...), `REFRESH_FAILED`, or `NO_SESSION`. */
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'UpstreamAuthError';
  }
}

declare global {
  var __ebAdminRefreshLocks: Map<string, Promise<string>> | undefined;
}

/** The in-flight refresh per session id. */
export function getRefreshLocks(): Map<string, Promise<string>> {
  return (globalThis.__ebAdminRefreshLocks ??= new Map());
}

/** The token endpoint for the identity mode, with the public web API key. */
export function refreshTokenUrl(): string {
  const key = getServerEnv().NEXT_PUBLIC_FIREBASE_API_KEY;
  const base = isEmulatorMode() ? EMULATOR_TOKEN_URL : PRODUCTION_TOKEN_URL;
  return `${base}?key=${encodeURIComponent(key)}`;
}

function isFresh(session: AdminSession, now: number): boolean {
  return session.idTokenExpiresAt - now > REFRESH_MARGIN_MS;
}

interface RefreshResponse {
  id_token: string;
  refresh_token: string;
  expires_in: string | number;
}

function parseRefreshResponse(body: unknown): RefreshResponse | null {
  if (typeof body !== 'object' || body === null) return null;
  const { id_token, refresh_token, expires_in } = body as Record<
    string,
    unknown
  >;
  if (typeof id_token !== 'string' || id_token.length === 0) return null;
  if (typeof refresh_token !== 'string' || refresh_token.length === 0) {
    return null;
  }
  const seconds = Number(expires_in);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return { id_token, refresh_token, expires_in: seconds };
}

/** Google's `{ error: { message: 'USER_DISABLED' } }` shape, or null. */
function googleErrorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const message = (error as { message?: unknown }).message;
  return typeof message === 'string' && GOOGLE_ERROR_CODE.test(message)
    ? message
    : null;
}

async function refresh(session: AdminSession): Promise<string> {
  let response: Response;
  try {
    response = await fetch(refreshTokenUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
      }).toString(),
      cache: 'no-store',
    });
  } catch (error) {
    throw new UpstreamAuthError(
      'REFRESH_FAILED',
      `token endpoint unreachable: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = googleErrorCode(body) ?? 'REFRESH_FAILED';
    throw new UpstreamAuthError(
      code,
      `token endpoint answered ${response.status} ${code}`,
    );
  }
  const parsed = parseRefreshResponse(body);
  if (!parsed) {
    throw new UpstreamAuthError(
      'REFRESH_FAILED',
      'token endpoint answered without id_token, refresh_token and expires_in',
    );
  }
  const updated = updateSessionTokens(session.id, {
    idToken: parsed.id_token,
    refreshToken: parsed.refresh_token,
    idTokenExpiresAt: Date.now() + Number(parsed.expires_in) * 1000,
  });
  if (!updated) {
    throw new UpstreamAuthError('NO_SESSION', 'session expired during refresh');
  }
  return updated.idToken;
}

/**
 * The ID token to send upstream for `session`: the stored one while more than
 * five minutes remain, otherwise the result of one refresh shared by every
 * concurrent caller for that session. On any refresh failure the session is
 * deleted and `UpstreamAuthError` is thrown with the Google error string, or
 * `REFRESH_FAILED` for a network error or a malformed answer.
 */
export async function getUpstreamIdToken(
  session: AdminSession,
): Promise<string> {
  // The caller's copy may predate a refresh another request finished; the
  // store holds the live record.
  const live = getSession(session.id);
  if (!live) throw new UpstreamAuthError('NO_SESSION', 'session expired');
  if (isFresh(live, Date.now())) return live.idToken;

  const locks = getRefreshLocks();
  let inflight = locks.get(live.id);
  if (!inflight) {
    inflight = refresh(live)
      .catch((error: unknown) => {
        deleteSession(live.id);
        const code =
          error instanceof UpstreamAuthError ? error.code : 'REFRESH_FAILED';
        console.warn(
          `upstream-token: refresh failed (${code}); session dropped`,
        );
        throw error instanceof UpstreamAuthError
          ? error
          : new UpstreamAuthError(code, String(error));
      })
      .finally(() => {
        locks.delete(live.id);
      });
    locks.set(live.id, inflight);
  }
  return inflight;
}

export function _resetForTesting(): void {
  globalThis.__ebAdminRefreshLocks = undefined;
}
