// Same-origin gate for state-changing routes (branch review B1/A4, decided in
// docs/plans/2026-09-05-admin-scaffold-c0-review-decisions.md): `POST /session`,
// `POST /sign-out` and every non-GET `/proxy/*` call accept only requests the
// browser marks as same-origin. `SameSite=Lax` already keeps the cookie off
// cross-site POSTs; this closes the login-CSRF gap that a cookie attribute
// cannot (a cross-site POST to /session carries no cookie but would still
// sign the browser in).
//
// Mechanism, in order: `Sec-Fetch-Site` when the browser sends it (every
// current Chrome and Firefox does) must be `same-origin`; without it, an
// `Origin` header must match the request's own origin; a request with
// neither (curl, unit tests, server-to-server) is not a browser and passes.

export const CROSS_SITE_CODE = 'CROSS_SITE';

export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null) return site.trim().toLowerCase() === 'same-origin';
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

/** The JSON refusal every gated route answers with. */
export function crossSiteResponse(): Response {
  return Response.json(
    { error: 'Cross-site request refused', code: CROSS_SITE_CODE },
    { status: 403 },
  );
}
