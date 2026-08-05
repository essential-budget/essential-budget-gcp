/**
 * Unit tests for the SSRF-guarded recipe fetcher (shopping-list + recipes plan,
 * section 8.5). Three layers are proven without touching the real network/DNS:
 *   1. the pure block-list classifiers, tested with the EXACT textual forms the
 *      WHATWG URL parser actually emits (bracketed IPv6, hex IPv4-mapped, NAT64) -
 *      not synthetic forms the live path never produces;
 *   2. `makeSafeLookup`, the DNS-rebinding defense: it refuses if ANY resolved
 *      address is internal and only ever returns validated addresses, so the
 *      socket connects to exactly what was checked (no validate-then-re-resolve);
 *   3. the fetch shell (redirects re-validated, size cap on decoded bytes, gzip
 *      decode, content-type, non-ok / network errors) via an injected getter.
 */

import { describe, it, expect } from 'bun:test';
import { Readable } from 'node:stream';
import * as zlib from 'node:zlib';
import type { LookupAddress } from 'node:dns';
import type { DnsLookupFn } from '../shopping/recipe-url-fetch.service';
import {
  isBlockedHostname,
  isBlockedAddress,
  makeSafeLookup,
  fetchRecipeHtml,
  RecipeFetchError,
  type HttpGetter,
  type RawResponse,
} from '../shopping/recipe-url-fetch.service';

const PUBLIC = 'http://93.184.216.34/r'; // public IP literal -> passes the pre-check, skips DNS

describe('isBlockedHostname', () => {
  it('blocks localhost / internal / local / metadata names', () => {
    for (const h of [
      'localhost',
      'app.localhost',
      'db.internal',
      'printer.local',
      'metadata',
      'metadata.google.internal',
    ]) {
      expect(isBlockedHostname(h)).toBe(true);
    }
  });
  it('allows a normal public hostname', () => {
    expect(isBlockedHostname('www.allrecipes.com')).toBe(false);
  });
});

describe('isBlockedAddress - IPv4', () => {
  it('blocks loopback / private / link-local(metadata) / CGNAT / multicast / 0', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.3.4',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
    ]) {
      expect(isBlockedAddress(ip)).toBe(true);
    }
  });
  it('allows a normal public IPv4', () => {
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
  });
});

describe('isBlockedAddress - IPv6 (the BLOCKER-2 regression: real parsed forms)', () => {
  it('blocks loopback / unspecified / link-local / unique-local', () => {
    for (const ip of ['::1', '::', 'fe80::1', 'fc00::1', 'fd12::3456:1']) {
      expect(isBlockedAddress(ip)).toBe(true);
    }
  });
  it('blocks IPv4-mapped internal in BOTH dotted and hex forms', () => {
    expect(isBlockedAddress('::ffff:127.0.0.1')).toBe(true); // dotted
    expect(isBlockedAddress('::ffff:7f00:1')).toBe(true); // hex (what URL emits)
    expect(isBlockedAddress('::ffff:a9fe:a9fe')).toBe(true); // ::ffff:169.254.169.254
  });
  it('blocks NAT64-embedded internal IPv4', () => {
    expect(isBlockedAddress('64:ff9b::7f00:1')).toBe(true); // -> 127.0.0.1
    expect(isBlockedAddress('64:ff9b::a9fe:a9fe')).toBe(true); // -> 169.254.169.254
  });
  it('blocks IPv4-compatible ::/96 embedded internal IPv4', () => {
    expect(isBlockedAddress('::127.0.0.1')).toBe(true);
    expect(isBlockedAddress('::169.254.169.254')).toBe(true);
  });
  it('blocks bracketed and mapped hosts in the EXACT form new URL() emits', () => {
    for (const url of [
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/r',
      'http://[::ffff:169.254.169.254]/',
    ]) {
      expect(isBlockedAddress(new URL(url).hostname)).toBe(true);
    }
  });
  it('allows a normal public IPv6 (bare and bracketed)', () => {
    const pub = '2606:2800:220:1:248:1893:25c8:1946';
    expect(isBlockedAddress(pub)).toBe(false);
    expect(isBlockedAddress(new URL(`http://[${pub}]/`).hostname)).toBe(false);
  });
  it('refuses a non-IP string', () => {
    expect(isBlockedAddress('not-an-ip')).toBe(true);
  });
});

// ---- DNS-rebinding defense (BLOCKER-1 regression) --------------------------
function fakeDns(byHost: Record<string, LookupAddress[]>): DnsLookupFn {
  const lookup = (
    host: string,
    _opts: unknown,
    cb: (e: Error | null, a?: LookupAddress[]) => void,
  ) => {
    const entry = byHost[host];
    if (!entry) return cb(new Error('ENOTFOUND'));
    cb(null, entry);
  };
  // `typeof dns.lookup` also carries a `__promisify__` property that a plain
  // double cannot supply, and `makeSafeLookup` never calls it. The cast states
  // that the double satisfies only the call signature, which is narrower and
  // more honest than widening the parameter to `any`.
  return lookup as unknown as DnsLookupFn;
}
function runLookup(
  lookup: ReturnType<typeof makeSafeLookup>,
  host: string,
): Promise<{ err: Error | null; addrs?: string | LookupAddress[] }> {
  return new Promise((resolve) => {
    lookup(host, { all: true }, (err, addrs) => resolve({ err, addrs }));
  });
}

describe('makeSafeLookup (DNS rebinding / TOCTOU defense)', () => {
  it('refuses when a hostname resolves to a metadata/private address', async () => {
    const lookup = makeSafeLookup(
      fakeDns({ 'rebind.evil': [{ address: '169.254.169.254', family: 4 }] }),
    );
    const { err, addrs } = await runLookup(lookup, 'rebind.evil');
    expect(err).toBeInstanceOf(RecipeFetchError);
    expect((err as RecipeFetchError).blocked).toBe(true);
    expect(addrs).toBeUndefined();
  });
  it('refuses if ANY resolved address is internal (mixed public + loopback)', async () => {
    const lookup = makeSafeLookup(
      fakeDns({
        mixed: [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
      }),
    );
    expect((await runLookup(lookup, 'mixed')).err).toBeInstanceOf(
      RecipeFetchError,
    );
  });
  it('returns ONLY validated addresses (the socket connects to what was checked)', async () => {
    const ok = [{ address: '93.184.216.34', family: 4 }];
    const lookup = makeSafeLookup(fakeDns({ good: ok }));
    const { err, addrs } = await runLookup(lookup, 'good');
    expect(err).toBeNull();
    expect(addrs).toEqual(ok);
  });
  it('refuses an empty resolution and a DNS failure', async () => {
    expect(
      (await runLookup(makeSafeLookup(fakeDns({ e: [] })), 'e')).err,
    ).toBeInstanceOf(RecipeFetchError);
    expect(
      (await runLookup(makeSafeLookup(fakeDns({})), 'missing')).err,
    ).toBeInstanceOf(RecipeFetchError);
  });
});

// ---- fetch shell ----------------------------------------------------------
function raw(
  p: Partial<RawResponse> & { bodyText?: string; bodyBytes?: Uint8Array } = {},
): RawResponse {
  const { bodyText, bodyBytes, ...rest } = p;
  const bytes = bodyBytes ?? Buffer.from(bodyText ?? '');
  return {
    status: 200,
    location: null,
    contentType: 'text/html',
    contentEncoding: '',
    body: Readable.from([bytes]),
    ...rest,
  };
}
const getter =
  (fn: (url: string) => RawResponse): HttpGetter =>
  async (t) =>
    fn(t.toString());

describe('fetchRecipeHtml', () => {
  it('returns HTML on a 200', async () => {
    expect(
      await fetchRecipeHtml(
        PUBLIC,
        getter(() => raw({ bodyText: '<html>recipe</html>' })),
      ),
    ).toBe('<html>recipe</html>');
  });

  it('decodes a gzip-encoded body', async () => {
    const gz = zlib.gzipSync(Buffer.from('<html>gz</html>'));
    expect(
      await fetchRecipeHtml(
        PUBLIC,
        getter(() => raw({ bodyBytes: gz, contentEncoding: 'gzip' })),
      ),
    ).toBe('<html>gz</html>');
  });

  it('rejects a non-http(s) scheme before any fetch', async () => {
    let called = false;
    const g = getter(() => {
      called = true;
      return raw({ bodyText: 'x' });
    });
    await expect(
      fetchRecipeHtml('file:///etc/passwd', g),
    ).rejects.toMatchObject({ blocked: true });
    expect(called).toBe(false);
  });

  it('rejects an invalid URL', async () => {
    await expect(
      fetchRecipeHtml(
        'http://',
        getter(() => raw()),
      ),
    ).rejects.toBeInstanceOf(RecipeFetchError);
  });

  it('rejects localhost / private-IPv4 / IPv6-literal hosts before any fetch', async () => {
    for (const url of [
      'http://localhost:8080/admin',
      'http://169.254.169.254/computeMetadata/v1/',
      'http://[::1]/',
      'http://[::ffff:169.254.169.254]/',
    ]) {
      let called = false;
      const g = getter(() => {
        called = true;
        return raw({ bodyText: 'x' });
      });
      await expect(fetchRecipeHtml(url, g)).rejects.toMatchObject({
        blocked: true,
      });
      expect(called).toBe(false);
    }
  });

  it('re-validates a redirect hop and blocks a redirect to a private address', async () => {
    const g = getter((url) =>
      url.includes('93.184.216.34')
        ? raw({ status: 302, location: 'http://169.254.169.254/' })
        : raw({ bodyText: 'should never get here' }),
    );
    await expect(fetchRecipeHtml(PUBLIC, g)).rejects.toMatchObject({
      blocked: true,
    });
  });

  it('follows a redirect to another public address', async () => {
    const g = getter((url) =>
      url.includes('93.184.216.34')
        ? raw({ status: 301, location: 'http://198.51.100.7/final' })
        : raw({ bodyText: '<html>final</html>' }),
    );
    expect(await fetchRecipeHtml(PUBLIC, g)).toBe('<html>final</html>');
  });

  it('rejects a non-HTML content-type', async () => {
    await expect(
      fetchRecipeHtml(
        PUBLIC,
        getter(() => raw({ contentType: 'application/json', bodyText: '{}' })),
      ),
    ).rejects.toBeInstanceOf(RecipeFetchError);
  });

  it('maps a non-ok status to a non-blocked error', async () => {
    await expect(
      fetchRecipeHtml(
        PUBLIC,
        getter(() => raw({ status: 404, bodyText: 'no' })),
      ),
    ).rejects.toMatchObject({ blocked: false });
  });

  it('maps a thrown network error to a non-blocked error', async () => {
    const g: HttpGetter = async () => {
      throw new Error('ECONNREFUSED');
    };
    await expect(fetchRecipeHtml(PUBLIC, g)).rejects.toMatchObject({
      blocked: false,
    });
  });

  it('aborts when the decoded body exceeds the size cap', async () => {
    const g = getter(() => raw({ bodyBytes: new Uint8Array(3 * 1024 * 1024) })); // 3 MB
    await expect(
      fetchRecipeHtml('http://93.184.216.34/big', g),
    ).rejects.toThrow(/too large/i);
  });

  it('trips the cap on DECODED bytes for a gzip bomb (small compressed, huge inflated)', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(3 * 1024 * 1024)); // ~3 MB of zeros -> tiny gzip
    expect(bomb.length).toBeLessThan(64 * 1024); // proves it is small ON THE WIRE
    await expect(
      fetchRecipeHtml(
        'http://93.184.216.34/bomb',
        getter(() => raw({ bodyBytes: bomb, contentEncoding: 'gzip' })),
      ),
    ).rejects.toThrow(/too large/i);
  });

  it('enforces the overall timeout when the upstream stalls (never settles otherwise)', async () => {
    const stall: HttpGetter = () => new Promise<RawResponse>(() => {}); // never resolves
    await expect(fetchRecipeHtml(PUBLIC, stall, 50)).rejects.toThrow(
      /too long/i,
    );
  });
});
