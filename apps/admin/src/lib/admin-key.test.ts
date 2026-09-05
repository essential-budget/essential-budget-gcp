// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetForTesting,
  AdminKeyUnavailableError,
  getAdminKey,
  getAdminKeyCache,
  getAdminKeyStatus,
} from './admin-key';
import { _resetForTesting as resetEnv } from './env';
import {
  readShippedSources,
  type SourceFile,
} from './test-support/source-files';

// The Secret Manager client is mocked at the module boundary (R12's evidence
// rule): what is asserted is this module's contract, not Google's SDK.
const { accessSecretVersion, initialize, close, constructed } = vi.hoisted(
  () => ({
    accessSecretVersion: vi.fn(),
    initialize: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    constructed: vi.fn(),
  }),
);

vi.mock('@google-cloud/secret-manager', () => ({
  SecretManagerServiceClient: class {
    constructor(options?: unknown) {
      constructed(options);
    }
    initialize = initialize;
    accessSecretVersion = accessSecretVersion;
    close = close;
  },
}));

const SECRET_NAME = 'projects/p/secrets/ADMIN_API_KEY/versions/latest';
// A value that looks like nothing else in the process, so a substring leak
// into a log line is unambiguous.
const KEY_VALUE = 'Xq7Zv2Lp9-test-Rt4Wm1Ns8Kb6Jd3Hf';
const ENV_FALLBACK_LITERAL = ['ADMIN_API', '_KEY'].join('');

const ENV = {
  FIREBASE_PROJECT_ID: 'eb-admin-test-project',
  ADMIN_ALLOWED_EMAILS: 'staff@example.com',
  ADMIN_API_BASE_URL: 'http://localhost:3000',
  ADMIN_API_KEY_SECRET: SECRET_NAME,
  NEXT_PUBLIC_FIREBASE_API_KEY: 'public-web-api-key-placeholder',
  NEXT_PUBLIC_USE_FIREBASE_EMULATOR: 'false',
} as const;

function stubEnv(values: Partial<Record<string, string>> = ENV) {
  for (const key of Object.keys(ENV)) vi.stubEnv(key, values[key]);
}

function serve(data: Uint8Array | string | null) {
  accessSecretVersion.mockResolvedValueOnce([
    { payload: data === null ? null : { data } },
  ]);
}

function resolvedPayload(value: string) {
  serve(new TextEncoder().encode(value));
}

/** Every argument of every console call made so far, as one string. */
function loggedText(spies: Array<ReturnType<typeof vi.spyOn>>): string {
  return spies
    .flatMap((spy) => spy.mock.calls)
    .flatMap((call) => call.map((arg: unknown) => String(arg)))
    .join('\n');
}

describe('getAdminKey', () => {
  let logs: Array<ReturnType<typeof vi.spyOn>>;

  beforeEach(() => {
    _resetForTesting();
    resetEnv();
    stubEnv();
    logs = (['debug', 'log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    accessSecretVersion.mockReset();
    initialize.mockReset().mockResolvedValue(undefined);
    close.mockClear();
    constructed.mockClear();
    _resetForTesting();
    resetEnv();
  });

  it('constructs nothing and reads no env at module load', async () => {
    stubEnv({});
    vi.resetModules();
    await import('./admin-key');
    expect(constructed).not.toHaveBeenCalled();
    expect(accessSecretVersion).not.toHaveBeenCalled();
    expect(loggedText(logs)).toBe('');
  });

  it('reads the named version once, trims it and caches the value', async () => {
    resolvedPayload(`  ${KEY_VALUE}\n`);
    await expect(getAdminKey()).resolves.toBe(KEY_VALUE);
    await expect(getAdminKey()).resolves.toBe(KEY_VALUE);
    expect(constructed).toHaveBeenCalledTimes(1);
    expect(accessSecretVersion).toHaveBeenCalledTimes(1);
    expect(accessSecretVersion).toHaveBeenCalledWith({ name: SECRET_NAME });
    expect(getAdminKeyCache()).toEqual({
      value: KEY_VALUE,
      lastError: null,
      inflight: null,
    });
  });

  it('closes the client after the read, on success and on failure', async () => {
    resolvedPayload(KEY_VALUE);
    await getAdminKey();
    expect(close).toHaveBeenCalledTimes(1);
    _resetForTesting();
    accessSecretVersion.mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
    await expect(getAdminKey()).rejects.toBeInstanceOf(
      AdminKeyUnavailableError,
    );
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('initialises the stub first, so a credential failure is reported by this module and never as a dangling rejection', async () => {
    initialize.mockRejectedValueOnce(
      new Error('Could not load the default credentials'),
    );
    await expect(getAdminKey()).rejects.toMatchObject({
      code: 'ADMIN_KEY_UNAVAILABLE',
      message: 'Could not load the default credentials',
    });
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(accessSecretVersion).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(initialize.mock.invocationCallOrder[0]).toBeLessThan(
      close.mock.invocationCallOrder[0],
    );
  });

  it('calls initialize before accessSecretVersion', async () => {
    resolvedPayload(KEY_VALUE);
    await getAdminKey();
    expect(initialize.mock.invocationCallOrder[0]).toBeLessThan(
      accessSecretVersion.mock.invocationCallOrder[0],
    );
  });

  it('accepts a string payload as well as bytes', async () => {
    serve(KEY_VALUE);
    await expect(getAdminKey()).resolves.toBe(KEY_VALUE);
  });

  it('shares one read between concurrent first callers', async () => {
    let release: (value: [unknown]) => void = () => undefined;
    accessSecretVersion.mockReturnValueOnce(
      new Promise<[unknown]>((resolve) => {
        release = resolve;
      }),
    );
    const first = getAdminKey();
    const second = getAdminKey();
    expect(getAdminKeyCache().inflight).not.toBeNull();
    release([{ payload: { data: new TextEncoder().encode(KEY_VALUE) } }]);
    await expect(Promise.all([first, second])).resolves.toEqual([
      KEY_VALUE,
      KEY_VALUE,
    ]);
    expect(accessSecretVersion).toHaveBeenCalledTimes(1);
    expect(getAdminKeyCache().inflight).toBeNull();
  });

  it('on failure caches nothing, keeps the reason and retries on the next call', async () => {
    accessSecretVersion.mockRejectedValueOnce(
      new Error('7 PERMISSION_DENIED: caller lacks secretAccessor'),
    );
    const error = await getAdminKey().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AdminKeyUnavailableError);
    expect(error).toMatchObject({
      code: 'ADMIN_KEY_UNAVAILABLE',
      name: 'AdminKeyUnavailableError',
      message: '7 PERMISSION_DENIED: caller lacks secretAccessor',
    });
    expect(getAdminKeyCache()).toEqual({
      value: null,
      lastError: '7 PERMISSION_DENIED: caller lacks secretAccessor',
      inflight: null,
    });

    resolvedPayload(KEY_VALUE);
    await expect(getAdminKey()).resolves.toBe(KEY_VALUE);
    expect(accessSecretVersion).toHaveBeenCalledTimes(2);
    expect(constructed).toHaveBeenCalledTimes(2);
    expect(getAdminKeyCache().lastError).toBeNull();
  });

  it('wraps a non-Error rejection in the same contract', async () => {
    accessSecretVersion.mockRejectedValueOnce('grpc channel closed');
    await expect(getAdminKey()).rejects.toMatchObject({
      code: 'ADMIN_KEY_UNAVAILABLE',
      message: 'grpc channel closed',
    });
  });

  it.each([
    ['a missing payload', null, /no payload/],
    ['an empty payload', '   \n', /is empty/],
  ])('treats %s as unavailable', async (_label, data, pattern) => {
    serve(data);
    await expect(getAdminKey()).rejects.toThrow(pattern);
    expect(getAdminKeyCache().value).toBeNull();
  });

  it('has no environment-variable fallback (R12)', async () => {
    vi.stubEnv(ENV_FALLBACK_LITERAL, 'env-fallback-value-must-not-be-used');
    accessSecretVersion.mockRejectedValueOnce(new Error('UNAVAILABLE'));
    await expect(getAdminKey()).rejects.toBeInstanceOf(
      AdminKeyUnavailableError,
    );
    expect(getAdminKeyCache().value).toBeNull();
  });

  it('is unavailable, with the env error as the reason, when the secret name is not configured', async () => {
    stubEnv({ ...ENV, ADMIN_API_KEY_SECRET: undefined });
    await expect(getAdminKey()).rejects.toThrow(/ADMIN_API_KEY_SECRET/);
    expect(constructed).not.toHaveBeenCalled();
    expect(accessSecretVersion).not.toHaveBeenCalled();
  });

  it('logs one loaded line with the length and never any part of the value', async () => {
    resolvedPayload(KEY_VALUE);
    await getAdminKey();
    await getAdminKeyStatus();
    const text = loggedText(logs);
    expect(text).toContain(`admin-key: loaded (${KEY_VALUE.length} chars)`);
    expect(text).not.toContain(KEY_VALUE);
    for (let start = 0; start + 6 <= KEY_VALUE.length; start += 1) {
      expect(text).not.toContain(KEY_VALUE.slice(start, start + 6));
    }
    expect(logs.flatMap((spy) => spy.mock.calls)).toHaveLength(2); // env mode + loaded
  });

  it('logs one unavailable line carrying the reason', async () => {
    accessSecretVersion.mockRejectedValueOnce(
      new Error('Could not load the default credentials'),
    );
    await getAdminKey().catch(() => undefined);
    expect(loggedText(logs)).toContain(
      'admin-key: unavailable: Could not load the default credentials',
    );
  });
});

describe('getAdminKeyStatus', () => {
  beforeEach(() => {
    _resetForTesting();
    resetEnv();
    stubEnv();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    accessSecretVersion.mockReset();
    _resetForTesting();
    resetEnv();
  });

  it('reports loaded with the length only', async () => {
    resolvedPayload(KEY_VALUE);
    await expect(getAdminKeyStatus()).resolves.toEqual({
      status: 'loaded',
      message: `loaded (${KEY_VALUE.length} chars)`,
    });
  });

  it('reports unavailable with the reason, and attempts a fresh load each time', async () => {
    accessSecretVersion.mockRejectedValueOnce(new Error('NOT_FOUND'));
    await expect(getAdminKeyStatus()).resolves.toEqual({
      status: 'unavailable',
      message: 'NOT_FOUND',
    });
    resolvedPayload(KEY_VALUE);
    await expect(getAdminKeyStatus()).resolves.toMatchObject({
      status: 'loaded',
    });
    expect(accessSecretVersion).toHaveBeenCalledTimes(2);
  });
});

// R12's "no fallback" is also enforced statically: no shipped source may
// name the bare admin-key env variable (only `ADMIN_API_KEY_SECRET`, the
// resource name, is allowed). The literal is assembled so this file cannot
// match itself even if the test-file skip were lost.
const BARE_ENV_NAME = new RegExp(`${ENV_FALLBACK_LITERAL}(?!_SECRET)`);

export function findAdminKeyEnvReads(
  files: SourceFile[],
): Array<{ path: string; line: number }> {
  const hits: Array<{ path: string; line: number }> = [];
  for (const file of files) {
    file.content.split('\n').forEach((text, index) => {
      if (BARE_ENV_NAME.test(text)) {
        hits.push({ path: file.path, line: index + 1 });
      }
    });
  }
  return hits;
}

describe('no admin-key env read in apps/admin/src', () => {
  it('self-check: flags a synthetic env read and passes the resource name', () => {
    expect(
      findAdminKeyEnvReads([
        {
          path: 'ok.ts',
          content: `const n = process.env.${ENV_FALLBACK_LITERAL}_SECRET;\n`,
        },
        {
          path: 'bad.ts',
          content: `export const k = process.env.${ENV_FALLBACK_LITERAL} ?? '';\n`,
        },
        {
          path: 'bad2.ts',
          content: `const { ${ENV_FALLBACK_LITERAL}: k } = process.env;\n`,
        },
      ]),
    ).toEqual([
      { path: 'bad.ts', line: 1 },
      { path: 'bad2.ts', line: 1 },
    ]);
  });

  it('sees the source tree, including the module under test', () => {
    const files = readShippedSources();
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.path.endsWith('lib/admin-key.ts'))).toBe(true);
  });

  it('finds no shipped file naming the bare env variable', () => {
    expect(findAdminKeyEnvReads(readShippedSources())).toEqual([]);
  });
});
