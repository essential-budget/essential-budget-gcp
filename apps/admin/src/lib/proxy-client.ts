// The browser's one way to the backend (slice plan C.2; representation
// decision 4 for the URL contract): every call goes to the app's own
// `/proxy/<path>` route, which attaches the staff identity and the admin
// key server-side. Client-only: import it from client components.

export interface ProxyResponse {
  status: number;
  /** The parsed JSON body, or null when the body is empty or not JSON. */
  json: unknown;
}

/**
 * `fetch('/proxy/<path>')` with the session cookie. `path` is the backend
 * path without a leading slash (`api/health`); leading slashes are dropped
 * so the proxy route always receives the segments the allowlist expects.
 * A network failure rejects, like `fetch` itself; an HTTP error does not.
 */
export async function proxyFetch(
  path: string,
  init?: RequestInit,
): Promise<ProxyResponse> {
  const response = await fetch(`/proxy/${path.replace(/^\/+/, '')}`, {
    cache: 'no-store',
    ...init,
    // The proxy answers 401 without the cookie; a caller may not opt out.
    credentials: 'same-origin',
  });
  const json: unknown = await response.json().catch(() => null);
  return { status: response.status, json };
}
