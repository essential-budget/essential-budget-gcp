// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isProxiedPath, joinProxyPath, PROXIED_PREFIXES } from './proxy-paths';

describe('isProxiedPath (R10)', () => {
  it('lists exactly the three prefixes of representation decision 4', () => {
    expect(PROXIED_PREFIXES).toEqual([
      'api/health',
      'api/users/profile',
      'api/admin/',
    ]);
  });

  it.each([
    'api/health',
    'api/health/deep',
    'api/users/profile',
    'api/users/profile/x',
    'api/admin/users',
    'api/admin/users/abc/notes',
  ])('forwards %s', (path) => {
    expect(isProxiedPath(path)).toBe(true);
  });

  it.each([
    ['api/budgets/x', 'an unlisted route'],
    ['api/budgets', 'an unlisted route'],
    ['api/users', 'the parent of a listed route'],
    ['api/users/profiles', 'a longer name than the listed route'],
    ['api/healthz', 'a longer name than the listed route'],
    ['api/admin', 'the admin prefix without its slash'],
    ['api/adminx/users', 'a longer name than the admin prefix'],
    ['/api/health', 'a leading slash'],
    ['API/HEALTH', 'a different case'],
    ['', 'an empty path'],
    ['api', 'the bare api root'],
    ['api/../api/health', 'a dot segment'],
    ['xapi/health', 'a prefix that appears mid-path'],
  ])('refuses %s (%s)', (path) => {
    expect(isProxiedPath(path)).toBe(false);
  });
});

describe('joinProxyPath', () => {
  it('joins decoded segments with slashes', () => {
    expect(joinProxyPath(['api', 'admin', 'users'])).toBe('api/admin/users');
  });

  it('re-encodes a segment so it cannot carry a slash, query or fragment upstream', () => {
    expect(joinProxyPath(['api', 'admin', 'a/b?c=1#d'])).toBe(
      'api/admin/a%2Fb%3Fc%3D1%23d',
    );
    expect(joinProxyPath(['api', 'admin', 'user name@x'])).toBe(
      'api/admin/user%20name%40x',
    );
  });

  it.each([
    [[], 'no segments'],
    [['api', '', 'health'], 'an empty segment'],
    [['api', '.', 'health'], 'a single-dot segment'],
    [['api', 'admin', '..', 'budgets'], 'a double-dot segment'],
    [['..'], 'only a double dot'],
  ])('refuses %j (%s)', (segments) => {
    expect(joinProxyPath(segments)).toBeNull();
  });

  it('never yields a path the allowlist would then accept from a traversal', () => {
    // `api/admin/../health` would resolve upstream to `api/health`, which is
    // allowlisted; the join refuses it before the allowlist ever runs.
    expect(joinProxyPath(['api', 'admin', '..', 'health'])).toBeNull();
    // A percent-encoded dot segment arrives decoded from Next and is refused
    // the same way; one that stays encoded is re-encoded, not resolved.
    expect(joinProxyPath(['api', 'admin', '%2e%2e', 'x'])).toBe(
      'api/admin/%252e%252e/x',
    );
  });
});
