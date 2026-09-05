import { importX509 } from 'jose';

// Google's ID-token signing keys (R5): the x509 JSON at the URL Firebase
// documents, keyed by `kid`, cached until the response's `Cache-Control:
// max-age` elapses and re-fetched once on an unknown `kid` (key rotation).
//
// The cache lives on `globalThis` (slice plan, representation decision 3) so
// every route bundle in `next dev` / `next start` shares one copy.

export const GOOGLE_X509_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface KeyCache {
  keys: Map<string, CryptoKey>;
  /** ms epoch after which the set is stale. */
  expiresAt: number;
  /** The fetch in progress, so concurrent callers share one request. */
  inflight: Promise<void> | null;
  /** ms epoch of the last re-fetch an unknown `kid` triggered (0 = never). */
  unknownKidRefetchAt: number;
}

/**
 * How often an unknown `kid` may force a re-fetch while the set is fresh.
 * Key rotation is rare; a stream of bogus `kid`s at the unauthenticated
 * `/session` route must not become a stream of requests to Google (branch
 * review B2).
 */
export const UNKNOWN_KID_REFETCH_COOLDOWN_MS = 60_000;

declare global {
  var __ebAdminGoogleKeys: KeyCache | undefined;
}

export class UnknownKeyError extends Error {
  constructor(readonly kid: string) {
    super(`google keys: no key with kid ${kid}`);
    this.name = 'UnknownKeyError';
  }
}

export function getKeyCache(): KeyCache {
  return (globalThis.__ebAdminGoogleKeys ??= {
    keys: new Map(),
    expiresAt: 0,
    inflight: null,
    unknownKidRefetchAt: 0,
  });
}

/** Seconds from a `Cache-Control` header's `max-age`, 0 when absent. */
export function parseMaxAge(cacheControl: string | null): number {
  const match = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl ?? '');
  return match ? Number(match[1]) : 0;
}

function isPemMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((pem) => typeof pem === 'string')
  );
}

async function fetchKeys(cache: KeyCache): Promise<void> {
  const response = await fetch(GOOGLE_X509_URL, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(
      `google keys: HTTP ${response.status} from ${GOOGLE_X509_URL}`,
    );
  }
  const body: unknown = await response.json();
  if (!isPemMap(body)) {
    throw new Error('google keys: response is not a { kid: pem } object');
  }
  const keys = new Map<string, CryptoKey>();
  for (const [kid, pem] of Object.entries(body)) {
    keys.set(kid, await importX509(pem, 'RS256'));
  }
  cache.keys = keys;
  cache.expiresAt =
    Date.now() + parseMaxAge(response.headers.get('cache-control')) * 1000;
}

function refresh(cache: KeyCache): Promise<void> {
  if (!cache.inflight) {
    cache.inflight = fetchKeys(cache).finally(() => {
      cache.inflight = null;
    });
  }
  return cache.inflight;
}

/**
 * The public key for `kid`. Fetches when the cache is empty or stale, and
 * once more when `kid` is unknown (at most once per
 * `UNKNOWN_KID_REFETCH_COOLDOWN_MS`); throws `UnknownKeyError` after that.
 */
export async function getGoogleKey(kid: string): Promise<CryptoKey> {
  const cache = getKeyCache();
  let refreshed = false;
  if (Date.now() >= cache.expiresAt) {
    await refresh(cache);
    refreshed = true;
  }
  let key = cache.keys.get(kid);
  if (
    !key &&
    !refreshed &&
    Date.now() - cache.unknownKidRefetchAt >= UNKNOWN_KID_REFETCH_COOLDOWN_MS
  ) {
    cache.unknownKidRefetchAt = Date.now();
    await refresh(cache);
    key = cache.keys.get(kid);
  }
  if (!key) throw new UnknownKeyError(kid);
  return key;
}

export function _resetForTesting(): void {
  globalThis.__ebAdminGoogleKeys = undefined;
}
