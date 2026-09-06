import { createMiddleware } from 'hono/factory';
import { secretEquals } from '../utils/secret-equals';

/**
 * The header the admin app's proxy sets on every `api/admin/*` request
 * (`apps/admin/src/lib/proxy-handler.ts`, lower-cased as `x-admin-key`;
 * header lookup is case-insensitive).
 */
export const ADMIN_KEY_HEADER = 'X-Admin-Key';

/** The `code` of the 401 this middleware answers with. */
export const ADMIN_KEY_REQUIRED = 'ADMIN_KEY_REQUIRED';

/**
 * Server-to-server gate on the staff API (`/api/admin/support/*`,
 * milestone S4 / D77): the request must carry `X-Admin-Key` equal to
 * `process.env.ADMIN_API_KEY`, the value the admin app reads from Secret
 * Manager (`ADMIN_API_KEY`, attached to the backend service by
 * `deploy-backend.yml`). The `requireSysCheckKey` shape plus a `code`.
 *
 * Ordered BEFORE `requireAuth` on the staff router, so an unkeyed caller never
 * triggers a token verification or a user lookup. Fails closed: an unset
 * environment variable rejects every request with the same 401.
 *
 * That fail-closed 401 describes THIS MIDDLEWARE only, never the deployed
 * system: Cloud Run resolves every `--update-secrets` reference when it
 * creates a revision, so with the mapping in `deploy-backend.yml` a missing
 * `ADMIN_API_KEY` secret (or one with no ENABLED version) fails the revision
 * and the deploy, not the request. The prior revision keeps serving. The
 * secret must exist with an enabled version, readable by the service
 * account, BEFORE the mapping merges (`docs/admin/admin-app.md` step 4; the
 * merge precondition in the A1 run state).
 *
 * OPTIONS passes through, as `requireAuth` does: a CORS preflight carries no
 * custom headers, and the staff router is called by the admin app's server
 * side without an Origin anyway.
 */
export const requireAdminKey = createMiddleware(async (c, next) => {
  if (c.req.method === 'OPTIONS') {
    return next();
  }

  const presented = c.req.header(ADMIN_KEY_HEADER);
  const expected = process.env.ADMIN_API_KEY;

  if (!secretEquals(presented, expected)) {
    return c.json({ error: 'Unauthorized', code: ADMIN_KEY_REQUIRED }, 401);
  }

  await next();
});
