// The browser's one way to the backend (slice plan C.2; representation
// decision 4 for the URL contract): every call goes to the app's own
// `/proxy/<path>` route, which attaches the staff identity and the admin
// key server-side. Client-only: import it from client components.

export interface ProxyResponse {
  status: number;
  /** The parsed JSON body, or null when the body is empty or not JSON. */
  json: unknown;
}

/** A binary response: the bytes on success, `null` on any refusal. */
export interface ProxyBlobResponse {
  status: number;
  blob: Blob | null;
}

/**
 * The app-relative URL for a backend path. Leading slashes are dropped so
 * the proxy route always receives the segments the allowlist expects; one
 * implementation, so the JSON and the blob call can never disagree about
 * where a path lives.
 */
function proxyUrl(path: string): string {
  return `/proxy/${path.replace(/^\/+/, '')}`;
}

/** The init every proxied call uses; `credentials` is not the caller's to set. */
function proxyInit(init?: RequestInit): RequestInit {
  return {
    cache: 'no-store',
    ...init,
    // The proxy answers 401 without the cookie; a caller may not opt out.
    credentials: 'same-origin',
  };
}

/**
 * `fetch('/proxy/<path>')` with the session cookie. `path` is the backend
 * path without a leading slash (`api/health`).
 * A network failure rejects, like `fetch` itself; an HTTP error does not.
 */
export async function proxyFetch(
  path: string,
  init?: RequestInit,
): Promise<ProxyResponse> {
  const response = await fetch(proxyUrl(path), proxyInit(init));
  const json: unknown = await response.json().catch(() => null);
  return { status: response.status, json };
}

/**
 * The same call for a response that carries BYTES rather than JSON
 * (slice plan representation decision 7, milestone Amendment 2): a support
 * attachment. `proxyFetch` always calls `.json()`, so it would answer `null`
 * for every image; this returns the `Blob` a component turns into an object
 * URL. Attachments must travel this way and never as an
 * `<img src="/proxy/...">`, which works today and breaks the moment the
 * proxy needs a header the browser will not attach to an image request.
 *
 * A refusal answers `{ status, blob: null }`: an error body is JSON, not an
 * image, and handing it back as a Blob would produce a broken picture rather
 * than a readable message.
 */
export async function proxyFetchBlob(path: string): Promise<ProxyBlobResponse> {
  const response = await fetch(proxyUrl(path), proxyInit());
  if (!response.ok) return { status: response.status, blob: null };
  const blob = await response.blob().catch(() => null);
  return { status: response.status, blob };
}
