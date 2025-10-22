import { BaseRepository } from './base.repository';
import type { User, Settings } from '../types/frontend-types';
import type {
  UserViewResult,
  SettingsViewResult,
  CreateUserParams,
  UpdateUserParams,
  CreateUserResult
} from '../types/repository-types';

/**
 * UserRepository - Stateless backend repository for user operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), the EventEmitter from BaseRepository can be used
 * to emit events that SSE endpoints can listen to.
 */
export class UserRepository extends BaseRepository<User> {
  /**
   * Find user by Firebase UID
   */
  async findByFirebaseUid(firebaseUid: string): Promise<User | null> {
    const results = await this.queryView<UserViewResult>('v_users', { firebase_uid: firebaseUid });

    if (results.length === 0) {
      return null;
    }

    const user = results[0] as unknown as User;

    // Load settings
    await this.loadSettings(user.id);

    // Emit event for SSE if needed
    this.emit('user:loaded', user);

    return user;
  }

  /**
   * Find user by ID
   */
  async findById(id: string): Promise<User | null> {
    const results = await this.queryView<UserViewResult>('v_users', { id });

    if (results.length === 0) {
      return null;
    }

    const user = results[0] as unknown as User;
    return user;
  }

  /**
   * Create new user with preferences and geo-blocking enforcement
   */
  async create(
    firebaseUid: string,
    email: string,
    displayName?: string,
    timezone?: string,
    signupCountry?: string,
    signupIpAddress?: string,
    attestedUsResident?: boolean
  ): Promise<User> {
    const params: CreateUserParams & {
      p_signup_country?: string;
      p_signup_ip_address?: string;
      p_attested_us_resident?: boolean;
    } = {
      p_firebase_uid: firebaseUid,
      p_email: email,
      p_display_name: displayName || null,
      p_provider: 'google',
      p_locale: 'en-US',
      p_timezone: timezone || null,
      p_photo_url: null,
      p_email_preferences: JSON.stringify({
        optOut: false,
        svcUpdates: false,
        features: false
      }),
      p_ai_preferences: null,
      p_signup_country: signupCountry || 'US',
      p_signup_ip_address: signupIpAddress || undefined,
      p_attested_us_resident: attestedUsResident !== undefined ? attestedUsResident : true
    };

    const result = await this.callProcedure<CreateUserResult[], typeof params>('fn_create_user', params, true);
    const userId = result[0].p_user_id;

    const user = await this.findById(userId);

    if (!user) {
      throw new Error('Failed to create user');
    }

    // Emit event for SSE
    this.emit('user:created', user);
    return user;
  }

  /**
   * Find or create user (handles race conditions with duplicate key retry)
   */
  async findOrCreate(firebaseUid: string, email: string, displayName?: string, timezone?: string): Promise<User> {
    const existingUser = await this.findByFirebaseUid(firebaseUid);

    if (existingUser) {
      return existingUser;
    }

    try {
      return await this.create(firebaseUid, email, displayName, timezone);
    } catch (error: unknown) {
      // Handle race condition: if user was created between find and create
      // PostgreSQL error code 23505 = unique constraint violation
      if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
        const retryUser = await this.findByFirebaseUid(firebaseUid);
        if (retryUser) {
          return retryUser;
        }
      }
      throw error;
    }
  }

  /**
   * Update user fields and preferences
   */
  async update(userId: string, updates: Partial<User>): Promise<User | null> {
    const params: UpdateUserParams = {
      p_user_id: userId,
      p_display_name: updates.nm || null,
      p_locale: updates.loc || null,
      p_timezone: null, // Timezone is now in settings
      p_email_preferences: null, // Email preferences moved to settings
      p_ai_preferences: null, // AI preferences moved to settings
      p_settings: null
    };

    await this.callProcedure<void, UpdateUserParams>('fn_update_user', params, true);

    const user = await this.findById(userId);

    if (user) {
      // Emit event for SSE
      this.emit('user:updated', user);
    }

    return user;
  }

  /**
   * Update user login timestamp (called on each login)
   * Only updates: last_login, display_name (if changed), provider
   */
  async updateLogin(userId: string, displayName?: string, provider?: string): Promise<User | null> {
    const params = {
      p_user_id: userId,
      p_display_name: displayName || null,
      p_provider: provider || null
    };

    await this.callProcedure<void, typeof params>('fn_update_user_login', params, true);

    const user = await this.findById(userId);

    if (user) {
      // Emit event for SSE
      this.emit('user:login', user);
    }

    return user;
  }

  /**
   * Update user settings
   */
  async updateSettings(userId: string, settings: Partial<Settings>): Promise<Settings> {
    const settingsJson = JSON.stringify(settings);

    const params: UpdateUserParams = {
      p_user_id: userId,
      p_display_name: null,
      p_locale: null,
      p_timezone: null,
      p_email_preferences: null,
      p_ai_preferences: null,
      p_settings: settingsJson
    };

    await this.callProcedure<void, UpdateUserParams>('fn_update_user', params, true);

    const updatedSettings = await this.loadSettings(userId);

    if (updatedSettings) {
      // Emit event for SSE
      this.emit('settings:updated', updatedSettings);
    }

    return updatedSettings!;
  }

  /**
   * Load user settings
   */
  async loadSettings(userId: string): Promise<Settings | null> {
    const results = await this.queryView<SettingsViewResult>('v_settings', { user_id: userId });

    if (results.length === 0) {
      return null;
    }

    const settings = results[0] as unknown as Settings;

    // Emit event for SSE if needed
    this.emit('settings:loaded', settings);

    return settings;
  }

  /**
   * Delete user (hard delete with cascading)
   */
  async delete(userId: string): Promise<void> {
    await this.callProcedure<void, { p_user_id: string }>('fn_delete_user', { p_user_id: userId }, true);

    // Emit event for SSE
    this.emit('user:deleted', { userId });
  }

  /**
   * Find user by identifier (Firebase UID or PostgreSQL ID)
   * Tries Firebase UID first, then falls back to PostgreSQL ID
   */
  async findByIdentifier(identifier: string): Promise<User | null> {
    const [user] = await this.sqlClient<Array<{
      id: string;
    }>>`
      SELECT id
      FROM users
      WHERE firebase_uid = ${identifier}
         OR id::text = ${identifier}
    `;

    if (!user) {
      return null;
    }

    // Use findById to get the full user object in correct format
    return this.findById(user.id);
  }
}

// Export singleton instance for backend use (deprecated - use factory function instead)
export const userRepository = new UserRepository();

/**
 * Factory function to create a new UserRepository instance with options
 * Use this in route handlers to ensure request isolation
 */
export function createUserRepository(options?: import('./base.repository').RepositoryOptions): UserRepository {
  return new UserRepository(options);
}