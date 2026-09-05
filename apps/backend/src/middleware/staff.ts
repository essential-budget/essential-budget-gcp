import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { sql as defaultSql } from '../db/config';

/** The `code` of the 403 this middleware answers with. */
export const NOT_STAFF = 'NOT_STAFF';

/**
 * The one database read this middleware makes, injectable so a test does not
 * have to reach for `mock.module` (process-wide in bun, D-034; the
 * `requireBetaFeature` seam in `auth.ts` is the precedent).
 */
export type StaffLookup = (
  pgUserId: string,
) => Promise<Array<{ is_staff: boolean }>>;

/**
 * Builds the lookup over a postgres client. `is_staff` is backend-only
 * (milestone S2): it is not on `v_users`, so it is not on the `pgUser` the
 * auth middleware already loaded, and it is read from `users` per request so
 * that `fn_set_staff(email, false, ...)` takes effect on the very next call.
 */
export function staffLookupWith(sql: typeof defaultSql): StaffLookup {
  return (pgUserId) =>
    sql<Array<{ is_staff: boolean }>>`
      SELECT is_staff FROM users WHERE id = ${pgUserId}::uuid
    `;
}

const lookupIsStaff = staffLookupWith(defaultSql);

/**
 * Staff gate (milestone S5, R12). Runs AFTER `requireAuth` (it needs
 * `pgUserId`), reads `users.is_staff` for that id and nothing else: never a
 * body field, a header or a token claim, so a forged `is_staff: true` from
 * the client changes nothing. Not staff, or no row, is `403 NOT_STAFF`.
 *
 * Sets `staffUserId` (the same PostgreSQL id) for handlers, which name it
 * in the `EXISTS (SELECT 1 FROM users u WHERE u.id = ${staffUserId} AND
 * u.is_staff)` predicate every staff mutation re-embeds (spec §6), so a
 * revoke that lands between this check and the write still writes zero rows.
 *
 * The 403 and the defensive 401 are `HTTPException`s with a `cause.code`;
 * the app's `onError` renders them as `{ error, code }` (`index.ts`).
 */
export function createRequireStaff(lookup: StaffLookup = lookupIsStaff) {
  return createMiddleware<{
    Variables: { pgUserId: string; staffUserId: string };
  }>(async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }

    const pgUserId = c.get('pgUserId');
    if (!pgUserId) {
      throw new HTTPException(401, {
        message: 'Authentication required',
        cause: { code: 'AUTH_REQUIRED' },
      });
    }

    const [row] = await lookup(pgUserId);

    if (row?.is_staff !== true) {
      throw new HTTPException(403, {
        message: 'Staff access required',
        cause: { code: NOT_STAFF },
      });
    }

    c.set('staffUserId', pgUserId);
    await next();
  });
}

/** The instance the staff router mounts (the real `users` read). */
export const requireStaff = createRequireStaff();
