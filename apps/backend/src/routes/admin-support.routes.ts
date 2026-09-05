import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { requireAuth } from '../middleware/auth';
import { requireAdminKey } from '../middleware/admin-key';
import { requireStaff } from '../middleware/staff';
import type { User } from '../types/frontend-types';

/**
 * Staff support API, mounted at `/api/admin/support` (support tickets A1,
 * spec §7, milestone R12, R13). The chain on every route, in this order
 * (S4, S5):
 *
 *   1. `requireAdminKey`  `X-Admin-Key` equals `ADMIN_API_KEY`, else
 *                         `401 ADMIN_KEY_REQUIRED`; an unkeyed caller never
 *                         reaches a token verification.
 *   2. `requireAuth`      the staff member's own Firebase ID token, loading
 *                         `pgUserId` like every other route.
 *   3. `requireStaff`     `users.is_staff` for that id, read per request,
 *                         else `403 NOT_STAFF`; sets `staffUserId`.
 *
 * The admin app's proxy sends both the key and the bearer on every
 * `api/admin/*` call (`apps/admin/src/lib/proxy-handler.ts`). Handlers land
 * with C.2; every staff mutation re-embeds the `is_staff` EXISTS predicate
 * (spec §6) so a revoke that lands mid-flight writes zero rows.
 *
 * MOUNT ORDER (index.ts): right after `/api/admin/users` and before every
 * `/api`-mounted sub-app that registers `use('*', requireAuth)`. Mounted
 * later, a request with neither token nor key would be answered
 * `401 AUTH_REQUIRED` by one of those apps before this chain ran; the
 * integration and e2e suites assert `ADMIN_KEY_REQUIRED` for exactly that
 * request, which is what pins the order.
 */
export const adminSupportApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    pgUser: User;
    staffUserId: string;
  };
}>();

adminSupportApp.use('*', requireAdminKey);
adminSupportApp.use('*', requireAuth);
adminSupportApp.use('*', requireStaff);

/** One concrete staff route: an HTTP method and a router-relative path. */
export interface StaffRoute {
  method: string;
  path: string;
}

/**
 * The staff router's concrete routes (method + path), read from the Hono
 * app's own registry so the list can never drift from what is mounted. The
 * wildcard middleware entries (`ALL /*`) are excluded. The R16 security e2e
 * (`e2e/tests/security/staff-routes.spec.ts`, D.1) reads this through
 * `src/scripts/print-staff-routes.ts` and asserts the three answers on
 * every entry, so a route registered here is covered the moment it exists.
 */
export function staffRouteList(): StaffRoute[] {
  return adminSupportApp.routes
    .filter((route) => route.method !== 'ALL')
    .map((route) => ({ method: route.method, path: route.path }));
}
