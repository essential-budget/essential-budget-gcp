import { SESSION_COOKIE } from '@/lib/session-cookie';

// Test support: a `cookies()`-shaped reader that holds the session cookie
// with `value`, or no cookie at all when `value` is undefined. Tests hand it
// to a mocked `next/headers` `cookies()` or to the cookie predicates directly.

export function sessionCookieReader(value: string | undefined) {
  return {
    get: (name: string | { name: string }) => {
      const key = typeof name === 'string' ? name : name.name;
      return key === SESSION_COOKIE && value !== undefined
        ? { name: key, value }
        : undefined;
    },
  };
}
