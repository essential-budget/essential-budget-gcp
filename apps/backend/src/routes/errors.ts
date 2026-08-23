import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { frontendErrorSchema } from '@my-eb-app/shared/schemas';
import { requireAuth } from '../middleware/auth';
import { createFrontendErrorRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { jsonValidator, queryValidator } from '../utils/validation-helpers';

/**
 * `/api/errors`: the frontend error rows.
 *
 * Written by the automatic senders (the global error boundary, the budget
 * service catch blocks, the API client's rate-limit diagnostic) and by the
 * in-app error log's "Report Error" action; read back by the person who
 * wrote them (in-app error log, slice B.1; requirements R6 to R8;
 * docs/core-platform/features/error-log/README.md, "Routes").
 *
 * SECURITY
 * - `requireAuth` on every method: it sets `pgUserId`, the PostgreSQL id of
 *   the caller, and that id is the ONLY scoping input either handler passes
 *   on. The Firebase uid reaches the repository only through
 *   `getRepositoryOptions` (tracing), never as a query parameter.
 * - `frontend_errors` is under row security, which is why both statements
 *   live in `FrontendErrorRepository` (the RETURNING-free insert; the read
 *   through the SECURITY DEFINER function that carries the `user_id`
 *   predicate). Nothing here queries the table directly.
 * - Input is validated with the shared Zod contract before a handler runs.
 */
const app = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string };
}>();

app.use('*', requireAuth);

/**
 * `GET /api/errors?limit=<n>`: `limit` defaults to 50 and, when present,
 * must be a 32-bit integer (`z.int32()`: -2147483648..2147483647), the range
 * of the `p_limit integer` parameter of `fn_frontend_errors_for_user`. That
 * bound is a TYPE check, not a clamp: every accepted value is one the
 * function can receive, and a value `integer` cannot hold (`1e10`,
 * `2147483648`) is the standard 400 instead of a PostgreSQL out-of-range
 * error surfacing as a 500.
 * The value is NOT clamped here: the function clamps it to 1..200 (reading
 * NULL as 50), so there is one clamp and it is the one that runs in
 * production.
 */
const listQuerySchema = z.object({
  limit: z.coerce.number().pipe(z.int32()).default(50),
});

/**
 * POST /api/errors
 * Record one frontend error for the caller.
 *
 * The body is `frontendErrorSchema`: the seven fields the automatic senders
 * have always posted (unchanged, milestone decision D2) plus the optional
 * `user_note` and `user_reported` that only Report Error sends. Answers
 * `201 { success: true }`. A failure to store answers the catch-all 500; the
 * caller is already reporting an error and gets one plain message back.
 *
 * @example
 * POST /api/errors
 * Authorization: Bearer <firebase-token>
 * {
 *   "error_name": "TypeError",
 *   "error_message": "Cannot read property 'foo' of undefined",
 *   "error_stack": "TypeError: Cannot read property...",
 *   "component_stack": "at BudgetPage...",
 *   "url": "https://app.example.com/budgets/123",
 *   "user_agent": "Mozilla/5.0...",
 *   "app_version": "1.2.3",
 *   "user_note": "I was renaming a category",
 *   "user_reported": true
 * }
 */
app.post('/', jsonValidator(frontendErrorSchema), async (c) => {
  const pgUserId = c.get('pgUserId');
  const errorData = c.req.valid('json');

  try {
    await createFrontendErrorRepository(getRepositoryOptions(c)).create(
      pgUserId,
      errorData,
    );

    console.log(
      `[Frontend Error] Logged error for user ${pgUserId}: ${errorData.error_name} - ${errorData.error_message}`,
    );

    return c.json({ success: true }, 201);
  } catch (error) {
    console.error('[Frontend Error] Failed to log error:', error);

    // Don't expose internal errors to client - they're trying to report an error
    // and we don't want to fail their error reporting
    throw new HTTPException(500, {
      message: 'Failed to log error. Please try again later.',
    });
  }
});

/**
 * GET /api/errors?limit=<n>
 * The caller's own rows, newest first, as `{ errors: FrontendErrorRecord[] }`
 * (the table's column names, `created_at` as an ISO string, stacks included:
 * they are the caller's own). No other user's row can appear: the predicate
 * is inside the definer function and `pgUserId` is its only input.
 */
app.get('/', queryValidator(listQuerySchema), async (c) => {
  const pgUserId = c.get('pgUserId');
  const { limit } = c.req.valid('query');

  const errors = await createFrontendErrorRepository(
    getRepositoryOptions(c),
  ).listForUser(pgUserId, limit);

  return c.json({ errors });
});

export default app;
