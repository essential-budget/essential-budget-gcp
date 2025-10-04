/**
 * UserRepository interface defines operations for managing user data in the budget tracking system.
 * This repository handles:
 * - Core user profile data
 * - Login tracking
 * - Last access timestamps
 * - User preferences
 *
 * Key Features:
 * - Supports both email and OAuth provider data
 * - Tracks first and last login dates
 * - Manages hard deletion of users with cascading deletes
 * - Handles user profile updates
 *
 * @remarks
 * User documents are top-level entities and serve as the root for all user-specific data.
 * Other entities (budgets, settings, etc.) reference the user ID as their parent.
 * All operations except loginUser operate on the currently logged-in user.
 */

import { Repository } from '@/core/repositories/Repository';
import { User } from '@my-eb-app/shared/types/budget-tracker';
import { User as FirebaseUser } from 'firebase/auth';
import { Observable } from 'rxjs';

export interface UserRepository extends Repository<User> {
  /**
   * Observable of the currently logged in user
   */
  user$: Observable<User | null>;

  /**
   * Set the current user, creating or updating user data
   * @param fbUser Firebase user object from authentication
   */
  setUser(fbUser: FirebaseUser): Promise<void>;

  /**
   * Updates user profile information for the current user
   * @param profile Partial user profile data to update
   * @throws Error if no user is currently logged in
   */
  updateProfile(profile: Partial<User>): Promise<void>;

  /**
   * Hard deletes the current user's account with cascading deletes
   * @throws Error if no user is currently logged in
   */
  hardDelete(): Promise<void>;

  /**
   * Checks if the current user exists
   * @throws Error if no user is currently logged in
   */
  exists(): Promise<boolean>;
}
