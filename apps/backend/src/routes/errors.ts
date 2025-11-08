import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import { sql } from '../db/config';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createUserRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { frontendErrorSchema } from '@my-eb-app/shared/schemas';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes - users must be authenticated
app.use('*', requireAuth);

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * POST /api/errors
 * Log a frontend error
 *
 * SECURITY:
 * - Requires authentication (user must be logged in)
 * - Validates all input with Zod schema
 * - Automatically associates error with authenticated user
 * - Sanitizes error data (stack traces stored but not exposed to other users)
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
 *   "app_version": "1.2.3"
 * }
 */
app.post('/', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Parse and validate request body
    const body = await c.req.json();
    const validation = frontendErrorSchema.safeParse(body);

    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid error data',
          details: validation.error.issues,
        },
        400,
      );
    }

    const errorData = validation.data;

    // Insert error into database
    const [insertedError] = await sql`
      INSERT INTO frontend_errors (
        user_id,
        error_name,
        error_message,
        error_stack,
        component_stack,
        url,
        user_agent,
        app_version
      ) VALUES (
        ${pgUser.id},
        ${errorData.error_name},
        ${errorData.error_message},
        ${errorData.error_stack || null},
        ${errorData.component_stack || null},
        ${errorData.url},
        ${errorData.user_agent || null},
        ${errorData.app_version || null}
      )
      RETURNING id, created_at
    `;

    console.log(
      `[Frontend Error] Logged error for user ${pgUser.id}: ${errorData.error_name} - ${errorData.error_message}`,
    );

    return c.json(
      {
        id: insertedError.id,
        created_at: insertedError.created_at,
      },
      201,
    );
  } catch (error) {
    console.error('[Frontend Error] Failed to log error:', error);

    // Don't expose internal errors to client - they're trying to report an error
    // and we don't want to fail their error reporting
    throw new HTTPException(500, {
      message: 'Failed to log error. Please try again later.',
    });
  }
});

export default app;
