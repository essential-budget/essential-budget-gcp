/**
 * SSRF-guarded outbound fetch for recipe URL import (shopping-list + recipes
 * plan, section 8.5). This is the FIRST place the backend fetches a USER-SUPPLIED
 * URL, so it is the one server-side request-forgery surface in the feature and is
 * locked down accordingly:
 *
 *   - scheme allow-list: http / https only (no file:, gopher:, data:, ...);
 *   - host block-list: localhost / *.internal / metadata names are refused before
 *     any DNS, and IP-literal hosts are classified directly;
 *   - DNS PINNING (the load-bearing anti-rebinding control): the connection is
 *     pinned to the exact address we validated. We do not validate a name and then
 *     let the HTTP client re-resolve it (that TOCTOU is the canonical SSRF/DNS-
 *     rebinding bypass). Instead we drive `node:http(s)` with a custom `lookup`
 *     that resolves ONCE, refuses if ANY resolved address is internal, and hands
 *     the socket only validated addresses. TLS SNI/cert validation still use the
 *     original hostname, so HTTPS is unaffected.
 *   - redirects are followed MANUALLY and each hop is re-validated + re-pinned;
 *   - a hard timeout (AbortController) and a response-size cap (applied to the
 *     DECODED bytes, so a compression bomb still trips it) bound the cost;
 *   - only an HTML content-type is accepted (a recipe page is HTML).
 *
 * The pure classifiers (`isBlockedHostname`, `isBlockedAddress`) and the validated
 * resolver (`makeSafeLookup`) are exported so the block-list + the rebinding
 * defense are unit-tested without the network; `fetchRecipeHtml` is the thin shell
 * over them, with an injectable getter seam for testing redirect/cap/content-type.
 */

import * as http from 'node:http';
import * as https from 'node:https';
import * as zlib from 'node:zlib';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB is plenty for a recipe page's HTML
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;

/** Thrown for any blocked / failed fetch; the route maps it to a 4xx/422. */
export class RecipeFetchError extends Error {
  constructor(
    message: string,
    /** true when the URL itself is disallowed (bad scheme/host) -> 400. */
    readonly blocked: boolean = false,
  ) {
    super(message);
    this.name = 'RecipeFetchError';
  }
}

/**
 * Whether a literal hostname is obviously internal (localhost / *.localhost /
 * *.internal / *.local / the cloud metadata host) and must never be fetched even
 * before DNS resolution. IP-literal hosts are classified by `isBlockedAddress`.
 */
export function isBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.internal') || h.endsWith('.local')) return true;
  if (h === 'metadata' || h === 'metadata.google.internal') return true;
  return false;
}

/** Strip surrounding brackets from an IPv6 URL host (`[::1]` -> `::1`). */
function unbracket(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/**
 * Whether a resolved IP address is in a range we must never reach: loopback,
 * private (RFC1918), link-local (incl. the 169.254.169.254 cloud metadata
 * address), carrier-grade NAT, unspecified, unique-local IPv6, IPv4-mapped IPv6
 * (in ANY textual form), and NAT64. Anything else (a normal public address) is
 * allowed. Accepts bracketed or bare IPv6.
 */
export function isBlockedAddress(address: string): boolean {
  const addr = unbracket(address.trim());
  const family = isIP(addr);
  if (family === 4) return isBlockedIPv4(addr);
  if (family === 6 || ipv6ToBytes(addr)) return isBlockedIPv6(addr);
  return true; // not a parseable IP -> refuse
}

function isBlockedIPv4(address: string): boolean {
  const parts = address.split('.').map((p) => parseInt(p, 10));
  if (
    parts.length !== 4 ||
    parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local (incl. 169.254.169.254 metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast + reserved
  return false;
}

/**
 * Parse any IPv6 literal (compressed, full, or with an embedded IPv4 tail such as
 * `::ffff:1.2.3.4`) to its 16 bytes, or null if unparseable. Byte-level parsing is
 * what makes the classifier robust: it does not depend on the textual form the URL
 * parser happens to emit (e.g. it normalizes `::ffff:127.0.0.1` to `::ffff:7f00:1`).
 */
function ipv6ToBytes(input: string): number[] | null {
  let s = unbracket(input.trim().toLowerCase());
  if (!s.includes(':')) return null;
  // Embedded IPv4 tail (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) -> two hextets.
  const v4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const o = v4[2].split('.').map((n) => parseInt(n, 10));
    if (o.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
    const hex = `${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
    s = v4[1] + hex;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail =
    halves.length === 2 ? (halves[1] ? halves[1].split(':') : []) : null;
  let groups: string[];
  if (tail === null) {
    groups = head;
  } else {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null; // "::" must stand for >= 1 zero group
    groups = [...head, ...Array(missing).fill('0'), ...tail];
  }
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const v = parseInt(g, 16);
    bytes.push((v >> 8) & 0xff, v & 0xff);
  }
  return bytes;
}

function isBlockedIPv6(address: string): boolean {
  const b = ipv6ToBytes(address);
  if (!b) return true; // unparseable -> refuse
  // unspecified :: and loopback ::1
  if (b.slice(0, 15).every((x) => x === 0) && (b[15] === 0 || b[15] === 1)) {
    return true;
  }
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // link-local fe80::/10
  if ((b[0] & 0xfe) === 0xfc) return true; // unique-local fc00::/7
  // IPv4-mapped ::ffff:0:0/96 -> classify the embedded IPv4.
  if (
    b.slice(0, 10).every((x) => x === 0) &&
    b[10] === 0xff &&
    b[11] === 0xff
  ) {
    return isBlockedIPv4(`${b[12]}.${b[13]}.${b[14]}.${b[15]}`);
  }
  // NAT64 64:ff9b::/96 -> classify the embedded IPv4.
  if (
    b[0] === 0x00 &&
    b[1] === 0x64 &&
    b[2] === 0xff &&
    b[3] === 0x9b &&
    b.slice(4, 12).every((x) => x === 0)
  ) {
    return isBlockedIPv4(`${b[12]}.${b[13]}.${b[14]}.${b[15]}`);
  }
  // IPv4-compatible ::/96 (deprecated ::a.b.c.d) -> classify the embedded IPv4.
  // (:: and ::1 are already handled above.)
  if (b.slice(0, 12).every((x) => x === 0)) {
    return isBlockedIPv4(`${b[12]}.${b[13]}.${b[14]}.${b[15]}`);
  }
  return false;
}

/** Validate a URL's scheme + literal host (no DNS - the pinned lookup does that). */
function assertFetchable(target: URL): void {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new RecipeFetchError(
      'Only http and https URLs can be imported.',
      true,
    );
  }
  const host = unbracket(target.hostname);
  if (isBlockedHostname(host)) {
    throw new RecipeFetchError('That address cannot be imported.', true);
  }
  // An IP-literal host never hits DNS, so validate it here.
  if (isIP(host) || ipv6ToBytes(host)) {
    if (isBlockedAddress(host)) {
      throw new RecipeFetchError('That address cannot be imported.', true);
    }
  }
}

/** Exported because it is the parameter type of `makeSafeLookup`, so a
 *  caller supplying a test double can name the contract it has to satisfy. */
export type DnsLookupFn = typeof dnsLookup;

/**
 * Build a `node:http` `lookup` that resolves a hostname ONCE, refuses if ANY
 * resolved address is internal, and returns only validated addresses - so the
 * socket connects to exactly what we checked. This is the DNS-rebinding defense:
 * validation and connection share one resolution. Exported (with an injectable DNS
 * impl) so the defense is unit-tested without real DNS.
 */
export function makeSafeLookup(dnsImpl: DnsLookupFn = dnsLookup) {
  return function safeLookup(
    hostname: string,
    options: { all?: boolean; family?: number },
    callback: (
      err: Error | null,
      address?: string | LookupAddress[],
      family?: number,
    ) => void,
  ): void {
    dnsImpl(
      hostname,
      { all: true, verbatim: true },
      (err, addresses: LookupAddress[]) => {
        if (err)
          return callback(
            new RecipeFetchError('Could not resolve that address.', true),
          );
        const list = Array.isArray(addresses) ? addresses : [];
        if (
          list.length === 0 ||
          list.some((a) => isBlockedAddress(a.address))
        ) {
          return callback(
            new RecipeFetchError('That address cannot be imported.', true),
          );
        }
        if (options && options.all) return callback(null, list);
        callback(null, list[0].address, list[0].family);
      },
    );
  };
}

const safeLookup = makeSafeLookup();

/** A normalized single HTTP response: status, the headers we use, + a byte stream. */
export interface RawResponse {
  status: number;
  location: string | null;
  contentType: string;
  contentEncoding: string;
  body: Readable;
}

/** Injectable "perform one GET" seam. The real impl pins DNS; tests inject a fake. */
export type HttpGetter = (target: URL) => Promise<RawResponse>;

const realHttpGet: HttpGetter = (target) =>
  new Promise<RawResponse>((resolve, reject) => {
    const mod = target.protocol === 'https:' ? https : http;
    const req = mod.request(
      target,
      {
        method: 'GET',
        lookup: safeLookup as http.ClientRequestArgs['lookup'],
        timeout: TIMEOUT_MS, // socket-inactivity timeout: frees a stalled-after-connect socket
        headers: {
          'User-Agent': 'EBudget-RecipeImport/1.0',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          location: (res.headers.location as string | undefined) ?? null,
          contentType:
            (res.headers['content-type'] as string | undefined) ?? '',
          contentEncoding: (
            (res.headers['content-encoding'] as string | undefined) ?? ''
          ).toLowerCase(),
          body: res,
        });
      },
    );
    // Free the socket on inactivity. The overall deadline (the Promise.race in
    // fetchRecipeHtml) is what guarantees the call SETTLES even if a Bun socket
    // destroy emits no event; this just stops a dead connection from lingering.
    req.on('timeout', () =>
      req.destroy(new RecipeFetchError('That page took too long.')),
    );
    req.on('error', reject);
    req.end();
  });

/**
 * Fetch a recipe page's HTML safely. Follows redirects manually so each hop is
 * re-validated + re-pinned, bounds time + size, decodes gzip/deflate/br, and
 * accepts only HTML. Returns the HTML string; throws `RecipeFetchError` on any
 * block/failure. `getImpl` keeps the network seam testable.
 */
export async function fetchRecipeHtml(
  rawUrl: string,
  getImpl: HttpGetter = realHttpGet,
  timeoutMs: number = TIMEOUT_MS,
): Promise<string> {
  let current: URL;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new RecipeFetchError('That is not a valid URL.', true);
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    assertFetchable(current); // scheme + literal-host pre-check (DNS is pinned in the getter)

    // Overall deadline that ALWAYS settles (a Bun socket destroy may emit no event,
    // so we cannot rely on the getter alone to reject a stalled upstream).
    let res: RawResponse;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      res = await Promise.race([
        getImpl(current),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new RecipeFetchError('That page took too long.')),
            timeoutMs,
          );
        }),
      ]);
    } catch (e) {
      if (e instanceof RecipeFetchError) throw e; // preserve a blocked-address / timeout verdict
      throw new RecipeFetchError('Could not reach that page.');
    } finally {
      clearTimeout(timer);
    }

    // Follow a redirect manually (re-validate + re-pin the next hop next loop).
    if (res.status >= 300 && res.status < 400) {
      res.body.destroy();
      if (!res.location)
        throw new RecipeFetchError('Could not reach that page.');
      try {
        current = new URL(res.location, current);
      } catch {
        throw new RecipeFetchError('That page redirected to an invalid URL.');
      }
      continue;
    }

    if (res.status < 200 || res.status >= 300) {
      res.body.destroy();
      throw new RecipeFetchError(
        `That page returned an error (${res.status}).`,
      );
    }

    if (!/text\/html|application\/xhtml/i.test(res.contentType)) {
      res.body.destroy();
      throw new RecipeFetchError('That link is not a web page we can read.');
    }

    return await readCapped(res);
  }

  throw new RecipeFetchError('That page redirected too many times.');
}

/** Decode (gzip/deflate/br) + read a response body up to MAX_BYTES of DECODED bytes. */
async function readCapped(res: RawResponse): Promise<string> {
  const stream = decodeStream(res.body, res.contentEncoding);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > MAX_BYTES) {
        res.body.destroy();
        throw new RecipeFetchError('That page is too large to import.');
      }
      chunks.push(chunk);
    }
  } catch (e) {
    if (e instanceof RecipeFetchError) throw e;
    throw new RecipeFetchError('Could not read that page.');
  }
  return new TextDecoder().decode(concat(chunks, total));
}

/** Wrap a byte stream in the right zlib decompressor for its content-encoding. */
function decodeStream(body: Readable, encoding: string): Readable {
  if (encoding === 'gzip' || encoding === 'x-gzip')
    return body.pipe(zlib.createGunzip());
  if (encoding === 'deflate') return body.pipe(zlib.createInflate());
  if (encoding === 'br') return body.pipe(zlib.createBrotliDecompress());
  return body; // identity / unknown -> read as-is
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
