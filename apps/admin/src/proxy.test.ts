// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session-cookie';
import { config, proxy } from './proxy';

const ORIGIN = 'http://localhost:3100';
const WELL_FORMED_ID = 'a'.repeat(64);

function request(path: string, cookie?: string) {
  return new NextRequest(`${ORIGIN}${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
}

describe('proxy.ts (optimistic session-cookie redirect)', () => {
  it('runs only on the four module routes and their sub-paths', () => {
    expect(config.matcher).toEqual([
      '/support/:path*',
      '/consultants/:path*',
      '/insights/:path*',
      '/health/:path*',
    ]);
  });

  it('redirects a request without the session cookie to /sign-in on the same origin', () => {
    const response = proxy(request('/health'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/sign-in`);
  });

  it('redirects when the cookie is present but cannot be a session id', () => {
    const response = proxy(request('/support', `${SESSION_COOKIE}=not-an-id`));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${ORIGIN}/sign-in`);
  });

  it('ignores other cookies', () => {
    const response = proxy(request('/insights', `other=${WELL_FORMED_ID}`));
    expect(response.status).toBe(307);
  });

  it('passes a request with a well-formed session cookie through, untouched', () => {
    const response = proxy(
      request('/health', `theme=dark; ${SESSION_COOKIE}=${WELL_FORMED_ID}`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('location')).toBeNull();
  });

  it('sends a browser on 127.0.0.1 to localhost (Next normalises loopback hosts; both resolve to the bound address)', () => {
    // NextURL rewrites 127.x.x.x and [::1] to `localhost`
    // (next/dist/server/web/next-url.js, REGEX_LOCALHOST_HOSTNAME), so the
    // redirect lands on the origin the docs tell the operator to use.
    const response = proxy(new NextRequest('http://127.0.0.1:3100/insights'));
    expect(response.headers.get('location')).toBe(`${ORIGIN}/sign-in`);
  });
});
