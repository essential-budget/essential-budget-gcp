import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { requireAuth } from '../middleware/auth';
import type { User } from '../types/frontend-types';

/**
 * User-side support API, mounted at `/api/support` (support tickets A1,
 * spec §7, milestone R6 to R11). Every route is `requireAuth` first; the
 * handlers (C.1) then run the rate limit where the spec lists one, validate
 * the body with `jsonValidator`, and call the repository with `pgUserId`
 * (never the Firebase uid) so every statement carries the ownership
 * predicate of spec §6.
 *
 * Mounted in `index.ts` beside `/api/admin/support`, before the `/api`
 * sub-apps that register a wildcard `requireAuth`, so this router's own
 * chain is what answers (the mount-order rule those apps already follow).
 */
const supportApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    pgUser: User;
  };
}>();

supportApp.use('*', requireAuth);

export default supportApp;
