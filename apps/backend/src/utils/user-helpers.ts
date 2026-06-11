import type { Context } from 'hono';
import { createUserRepository } from '../repositories';
import type { RepositoryOptions } from '../repositories/base.repository';
import type { User } from '../types/frontend-types';

/**
 * Ensure PostgreSQL user exists for Firebase user
 *
 * This is the single source of truth for getting or creating a PostgreSQL user
 * from a Firebase authentication. Extracts duplicated logic from 7+ route files.
 *
 * @param firebaseUid - Firebase user UID
 * @param email - User email (can be undefined)
 * @param options - Repository options (correlationId, transactionClient, etc.)
 * @param timezone - Optional timezone for new users
 * @returns The PostgreSQL user record
 */
export async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: RepositoryOptions,
  timezone?: string,
): Promise<User> {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '', timezone);
}

/**
 * Get the authenticated user's PostgreSQL record from request context.
 *
 * requireAuth/requirePremium already fetched the user row this request and
 * stored it via c.set('pgUser', ...). Reading it here saves a duplicate
 * findByFirebaseUid query per route. Falls back to ensurePostgresUser for
 * any caller running outside those middlewares.
 */
export async function getAuthenticatedPgUser(
  c: Context,
  options: RepositoryOptions,
): Promise<User> {
  const cached = c.get('pgUser') as User | undefined;
  if (cached) {
    return cached;
  }
  const user = c.get('user') as { uid: string; email?: string } | undefined;
  if (!user) {
    throw new Error(
      'getAuthenticatedPgUser called without authentication context',
    );
  }
  return ensurePostgresUser(
    user.uid,
    user.email,
    options,
    c.req.header('X-Timezone'),
  );
}
