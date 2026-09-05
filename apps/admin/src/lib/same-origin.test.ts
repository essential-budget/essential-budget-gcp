// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crossSiteResponse, isSameOriginRequest } from './same-origin';

const URL_ = 'http://localhost:3100/session';
const req = (headers: Record<string, string>) =>
  new Request(URL_, { method: 'POST', headers });

describe('isSameOriginRequest', () => {
  it.each([
    ['Sec-Fetch-Site same-origin', { 'sec-fetch-site': 'same-origin' }, true],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }, false],
    ['Sec-Fetch-Site same-site', { 'sec-fetch-site': 'same-site' }, false],
    [
      'Sec-Fetch-Site none (top-level navigation)',
      { 'sec-fetch-site': 'none' },
      false,
    ],
    [
      'Sec-Fetch-Site wins over a matching Origin',
      { 'sec-fetch-site': 'cross-site', origin: 'http://localhost:3100' },
      false,
    ],
    [
      'no Sec-Fetch-Site, matching Origin',
      { origin: 'http://localhost:3100' },
      true,
    ],
    [
      'no Sec-Fetch-Site, other Origin',
      { origin: 'https://evil.example' },
      false,
    ],
    ['no Sec-Fetch-Site, Origin null (opaque)', { origin: 'null' }, false],
    [
      'no Sec-Fetch-Site, Origin with a path (not a URL origin)',
      { origin: 'http://localhost:3100/x' },
      true,
    ],
    ['no Sec-Fetch-Site, malformed Origin', { origin: '::not a url::' }, false],
    ['neither header (not a browser)', {}, true],
  ])('%s', (_name, headers, expected) => {
    expect(isSameOriginRequest(req(headers))).toBe(expected);
  });

  it('compares the whole origin, port included', () => {
    expect(isSameOriginRequest(req({ origin: 'http://localhost:3000' }))).toBe(
      false,
    );
  });
});

describe('crossSiteResponse', () => {
  it('is a 403 JSON with the CROSS_SITE code and no cookie', async () => {
    const response = crossSiteResponse();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: 'Cross-site request refused',
      code: 'CROSS_SITE',
    });
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
