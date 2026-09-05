import { getServerEnv } from '@/lib/env';

// The backend admin key (R12, S6): read from Secret Manager through
// Application Default Credentials on first use, held in process memory only,
// never logged, never written to disk, and with NO environment-variable
// fallback (a test scans `src/` for the bare env name and fails on a hit).
// `ADMIN_API_KEY_SECRET` names the version resource to read.
//
// A failed read does not stop the server: the value stays unloaded, the
// reason is kept (message only) for the Health page, and every caller gets
// `AdminKeyUnavailableError` until a later call succeeds. The proxy (C.1)
// turns that into `503 ADMIN_KEY_UNAVAILABLE` and makes no upstream call.
//
// The cache lives on `globalThis` (slice plan, representation decision 3) so
// every route bundle in `next dev` / `next start` shares one copy. The
// client is imported and constructed lazily, inside the read, so neither
// `next build` nor module load touches google-gax or any credential.

export interface AdminKeyCache {
  value: string | null;
  /** The last failure's message, never its value; null after a success. */
  lastError: string | null;
  /** The read in progress, so concurrent callers share one request. */
  inflight: Promise<string> | null;
}

declare global {
  var __ebAdminKey: AdminKeyCache | undefined;
}

export class AdminKeyUnavailableError extends Error {
  readonly code = 'ADMIN_KEY_UNAVAILABLE' as const;

  constructor(message: string) {
    super(message);
    this.name = 'AdminKeyUnavailableError';
  }
}

export interface AdminKeyStatus {
  status: 'loaded' | 'unavailable';
  /** Safe to render: the length on success, the failure reason otherwise. */
  message: string;
}

export function getAdminKeyCache(): AdminKeyCache {
  return (globalThis.__ebAdminKey ??= {
    value: null,
    lastError: null,
    inflight: null,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readSecret(): Promise<string> {
  const name = getServerEnv().ADMIN_API_KEY_SECRET;
  const { SecretManagerServiceClient } = await import(
    '@google-cloud/secret-manager'
  );
  const client = new SecretManagerServiceClient();
  try {
    // The generated client chains `this.initialize().catch((err) => { throw
    // err; })` inside every call, a dangling promise that surfaces a stub or
    // credential failure as an unhandledRejection at the process level (seen
    // under `next dev` with no ADC file). Initialising first, through a
    // promise this code awaits, makes that failure ours to report.
    await client.initialize();
    const [version] = await client.accessSecretVersion({ name });
    const data = version.payload?.data;
    if (data === null || data === undefined) {
      throw new Error(`secret version ${name} has no payload`);
    }
    const value = Buffer.from(data).toString('utf8').trim();
    if (value.length === 0) {
      throw new Error(`secret version ${name} is empty`);
    }
    return value;
  } finally {
    // One read per process lifetime on success; nothing to keep open.
    await client.close().catch(() => undefined);
  }
}

/**
 * The admin key. Reads Secret Manager on the first call and caches the value
 * for the life of the process; concurrent first callers share one read. On
 * failure nothing is cached, the reason is recorded, and the next call
 * retries. Throws `AdminKeyUnavailableError` (never the SDK's error, whose
 * shape is not this module's contract).
 */
export function getAdminKey(): Promise<string> {
  const cache = getAdminKeyCache();
  if (cache.value !== null) return Promise.resolve(cache.value);
  if (!cache.inflight) {
    cache.inflight = readSecret()
      .then((value) => {
        cache.value = value;
        cache.lastError = null;
        console.info(`admin-key: loaded (${value.length} chars)`);
        return value;
      })
      .catch((error: unknown) => {
        const message = errorMessage(error);
        cache.lastError = message;
        console.warn(`admin-key: unavailable: ${message}`);
        throw new AdminKeyUnavailableError(message);
      })
      .finally(() => {
        cache.inflight = null;
      });
  }
  return cache.inflight;
}

/**
 * For the Health page: attempts a load (so a secret created after start is
 * picked up on the next visit) and reports the outcome without the value.
 */
export async function getAdminKeyStatus(): Promise<AdminKeyStatus> {
  try {
    const value = await getAdminKey();
    return { status: 'loaded', message: `loaded (${value.length} chars)` };
  } catch (error: unknown) {
    return { status: 'unavailable', message: errorMessage(error) };
  }
}

export function _resetForTesting(): void {
  globalThis.__ebAdminKey = undefined;
}
