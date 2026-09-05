// The proxy's path allowlist (R10, S7, slice plan representation decision 4).
// Only these backend paths are ever reached through `/proxy/<path>`; anything
// else is a 404 from the proxy with no upstream call, so the admin app can
// never become an open relay to the API.
//
// A prefix without a trailing slash matches the path itself or a sub-path
// (`api/health`, `api/health/x`), never a longer name (`api/healthz`); a
// prefix ending in `/` matches anything under it (`api/admin/users`). This is
// stricter than the decision's "starts with", by design: a narrower match can
// only ever refuse a path the backend has no route for anyway.

export const PROXIED_PREFIXES = [
  'api/health',
  'api/users/profile',
  'api/admin/',
] as const;

/** True when `path` (no leading slash, no query) may be forwarded. */
export function isProxiedPath(path: string): boolean {
  return PROXIED_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * The upstream path from the route's decoded `[...path]` segments, each
 * re-encoded so it can carry no `/`, `?` or `#` into the upstream URL. Null
 * when any segment is empty or a dot segment (`.`, `..`), which `new URL`
 * would otherwise resolve to a different upstream path than the allowlist
 * checked.
 */
export function joinProxyPath(segments: readonly string[]): string | null {
  if (segments.length === 0) return null;
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      return null;
    }
  }
  return segments.map((segment) => encodeURIComponent(segment)).join('/');
}
