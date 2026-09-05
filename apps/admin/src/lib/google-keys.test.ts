// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetForTesting,
  getGoogleKey,
  getKeyCache,
  GOOGLE_X509_URL,
  parseMaxAge,
  UNKNOWN_KID_REFETCH_COOLDOWN_MS,
  UnknownKeyError,
} from './google-keys';

// A self-signed certificate generated for this test with its private key
// discarded (`openssl req -x509 -newkey rsa:2048 -nodes -keyout /dev/null`).
// It carries nothing but a public key; `importX509` reads the SPKI out of it.
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDHTCCAgWgAwIBAgIUNDG3RbCgOOW6Q06FBxFodeuFFJ4wDQYJKoZIhvcNAQEL
BQAwHTEbMBkGA1UEAwwSZWItYWRtaW4tdGVzdC1vbmx5MCAXDTI2MDkwNTEwNDQy
M1oYDzIxMjYwODEyMTA0NDIzWjAdMRswGQYDVQQDDBJlYi1hZG1pbi10ZXN0LW9u
bHkwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDtW/ki/ZmIQ+49lvyH
0pPzeRRcpl34E26lVfq4RlJgqD0AU8Ofnbg+inEydtRGgsAvY5g5qZPH2TPZSy9+
4ak/3xOqZaQ2IY7R5Sp3tKkboXp+ceiOBWb94KwN2CuIBwUCQVbk9joBMG29a581
62aajQRuIbdvKkdxIkx7fnqFFyOsnN79jv+NWxI5MBPPr/qSQSSPGb6aZCY4M7Nk
ceCb13JTNh4x9ZWK1moIfP2LBlX2gMTL1jYn8+2piiyYUwdvXEjdVNWEEJKpRae0
CRX7gYeI0MHutHxL4EFCFbsRbX8Ts7b4ZenOkZecyzojt89YRi66TqypMSSKnIVp
qXPlAgMBAAGjUzBRMB0GA1UdDgQWBBS407P/DkFgndtaDhegqDhrAefivDAfBgNV
HSMEGDAWgBS407P/DkFgndtaDhegqDhrAefivDAPBgNVHRMBAf8EBTADAQH/MA0G
CSqGSIb3DQEBCwUAA4IBAQCoUMteWKaePuYL1KEWAX1bV9KzTNy80G28n2OuQI70
I5lTkqDU+DGAVNmL7Yx+26jqLseRft3Hu4zAB4gHEeTA1a0h7Hh6XvVNYV7xtiz+
hkuI8ivrfF0kYV1jo2Y9n7ku1/qufpSIVIEwG7eHw7L4UtWyyHME2VvePhMm1kZc
VsoKT13WhM5swwrCsypzlVOFW2cCqomPPXMq6b+0CIiHdsah4CUI9PtB7KgxU/yU
P8uBK2salij7iHwKWzuaOPoTQN2dGgE6pXPJQqumaQc9O0xMF50FCBbeofwmVMiU
WGgZgsmrCZ4ADsnG4poONs/9A4/zE7R8Mcgt+x+msjl6
-----END CERTIFICATE-----`;

type Served = { body: unknown; status?: number; maxAge?: number | null };

function serve(...responses: Served[]) {
  const fetchMock = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    const headers = new Headers();
    if (next.maxAge !== null) {
      headers.set('cache-control', `public, max-age=${next.maxAge ?? 3600}`);
    }
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('parseMaxAge', () => {
  it.each([
    ['public, max-age=19302, must-revalidate, no-transform', 19302],
    ['max-age=60', 60],
    ['MAX-AGE=5', 5],
    ['no-cache', 0],
    ['', 0],
    [null, 0],
  ])('%j -> %d seconds', (header, seconds) => {
    expect(parseMaxAge(header)).toBe(seconds);
  });
});

describe('getGoogleKey', () => {
  beforeEach(() => {
    _resetForTesting();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-05T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    _resetForTesting();
  });

  it('fetches the x509 set once, imports each entry as an RS256 public key and caches it', async () => {
    const fetchMock = serve({
      body: { 'kid-a': TEST_CERT, 'kid-b': TEST_CERT },
    });
    const key = await getGoogleKey('kid-a');
    expect(key.type).toBe('public');
    expect(key.algorithm).toMatchObject({
      name: 'RSASSA-PKCS1-v1_5',
      hash: { name: 'SHA-256' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(GOOGLE_X509_URL, {
      cache: 'no-store',
    });

    // A known kid, within max-age: no second fetch.
    expect(await getGoogleKey('kid-b')).toBe(getKeyCache().keys.get('kid-b'));
    expect(await getGoogleKey('kid-a')).toBe(key);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('re-fetches exactly once for an unknown kid and then reports it', async () => {
    const fetchMock = serve(
      { body: { 'kid-a': TEST_CERT } },
      { body: { 'kid-a': TEST_CERT } },
    );
    await getGoogleKey('kid-a');
    await expect(getGoogleKey('kid-rotated')).rejects.toBeInstanceOf(
      UnknownKeyError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('re-fetches for an unknown kid at most once per cooldown, then again after it (B2)', async () => {
    const fetchMock = serve(
      { body: { 'kid-a': TEST_CERT }, maxAge: 3600 },
      { body: { 'kid-a': TEST_CERT }, maxAge: 3600 },
      { body: { 'kid-a': TEST_CERT }, maxAge: 3600 },
    );
    await getGoogleKey('kid-a');
    await expect(getGoogleKey('bogus-1')).rejects.toBeInstanceOf(
      UnknownKeyError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Five more bogus kids inside the cooldown: no request leaves.
    for (const kid of ['bogus-2', 'bogus-3', 'bogus-4', 'bogus-5', 'bogus-6']) {
      await expect(getGoogleKey(kid)).rejects.toBeInstanceOf(UnknownKeyError);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(UNKNOWN_KID_REFETCH_COOLDOWN_MS);
    await expect(getGoogleKey('bogus-7')).rejects.toBeInstanceOf(
      UnknownKeyError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('finds a rotated key on the single re-fetch', async () => {
    const fetchMock = serve(
      { body: { 'kid-a': TEST_CERT } },
      { body: { 'kid-a': TEST_CERT, 'kid-new': TEST_CERT } },
    );
    await getGoogleKey('kid-a');
    expect((await getGoogleKey('kid-new')).type).toBe('public');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not re-fetch twice in one call when the set was just refreshed', async () => {
    const fetchMock = serve({ body: { 'kid-a': TEST_CERT } });
    await expect(getGoogleKey('kid-missing')).rejects.toBeInstanceOf(
      UnknownKeyError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('honours max-age: one fetch while fresh, one more once it elapses', async () => {
    const fetchMock = serve(
      { body: { 'kid-a': TEST_CERT }, maxAge: 100 },
      { body: { 'kid-a': TEST_CERT }, maxAge: 100 },
    );
    await getGoogleKey('kid-a');
    vi.advanceTimersByTime(99_000);
    await getGoogleKey('kid-a');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    await getGoogleKey('kid-a');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('treats a response without max-age as immediately stale', async () => {
    const fetchMock = serve(
      { body: { 'kid-a': TEST_CERT }, maxAge: null },
      { body: { 'kid-a': TEST_CERT }, maxAge: null },
    );
    await getGoogleKey('kid-a');
    await getGoogleKey('kid-a');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight fetch between concurrent callers', async () => {
    const fetchMock = serve({
      body: { 'kid-a': TEST_CERT, 'kid-b': TEST_CERT },
    });
    const [a, b] = await Promise.all([
      getGoogleKey('kid-a'),
      getGoogleKey('kid-b'),
    ]);
    expect(a.type).toBe('public');
    expect(b.type).toBe('public');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getKeyCache().inflight).toBeNull();
  });

  it('caches nothing on an HTTP error and retries on the next call', async () => {
    const fetchMock = serve(
      { body: {}, status: 503 },
      { body: { 'kid-a': TEST_CERT } },
    );
    await expect(getGoogleKey('kid-a')).rejects.toThrow(/HTTP 503/);
    expect(getKeyCache().keys.size).toBe(0);
    expect((await getGoogleKey('kid-a')).type).toBe('public');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([['a string'], [['array']], [{ kid: 42 }]])(
    'rejects a body that is not a { kid: pem } object: %j',
    async (body) => {
      serve({ body });
      await expect(getGoogleKey('kid-a')).rejects.toThrow(
        /not a \{ kid: pem \}/,
      );
    },
  );

  it('rejects a body whose pem is not a certificate', async () => {
    serve({ body: { 'kid-a': 'not a certificate' } });
    await expect(getGoogleKey('kid-a')).rejects.toThrow();
    expect(getKeyCache().keys.size).toBe(0);
  });

  it('keeps one cache per process on globalThis', () => {
    expect(getKeyCache()).toBe(globalThis.__ebAdminGoogleKeys);
    expect(getKeyCache()).toBe(getKeyCache());
  });
});
