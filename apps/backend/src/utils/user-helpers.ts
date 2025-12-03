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
  return userRepository.findOrCreate(firebaseUid, email || '', undefined, timezone);
}
