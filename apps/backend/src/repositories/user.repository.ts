import { BaseRepository } from './base.repository';
import { BehaviorSubject, Observable } from 'rxjs';
import type { User, Settings } from '../types/frontend-types';
import type {
  UserViewResult,
  SettingsViewResult,
  CreateUserParams,
  UpdateUserParams,
  CreateUserResult
} from '../types/repository-types';

export class UserRepository extends BaseRepository<User> {
  private currentUser$ = new BehaviorSubject<User | null>(null);
  private settings$ = new BehaviorSubject<Settings | null>(null);

  /**
   * Get observable stream of current user
   */
  get user$(): Observable<User | null> {
    return this.currentUser$.asObservable();
  }

  /**
   * Get observable stream of user settings
   */
  get userSettings$(): Observable<Settings | null> {
    return this.settings$.asObservable();
  }

  /**
   * Find user by Firebase UID and load into stream
   */
  async findByFirebaseUid(firebaseUid: string): Promise<User | null> {
    const results = await this.queryView<UserViewResult>('v_users', { firebase_uid: firebaseUid });

    if (results.length === 0) {
      this.currentUser$.next(null);
      return null;
    }

    const user = results[0] as unknown as User;
    this.currentUser$.next(user);

    // Load settings
    await this.loadSettings(user.id);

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
    this.currentUser$.next(user);

    return user;
  }

  /**
   * Create new user with preferences
   */
  async create(firebaseUid: string, email: string, displayName?: string): Promise<User> {
    const params: CreateUserParams = {
      p_firebase_uid: firebaseUid,
      p_email: email,
      p_display_name: displayName || null,
      p_provider: 'google',
      p_locale: 'en-US',
      p_photo_url: null,
      p_email_preferences: JSON.stringify({
        optOut: false,
        svcUpdates: false,
        features: false
      }),
      p_ai_preferences: null
    };

    const result = await this.callProcedure<CreateUserResult[], CreateUserParams>('sp_create_user', params);
    const userId = result[0].p_user_id;
    const user = await this.findById(userId);

    if (!user) {
      throw new Error('Failed to create user');
    }

    this.emit('user:created', user);
    return user;
  }

  /**
   * Find or create user
   */
  async findOrCreate(firebaseUid: string, email: string, displayName?: string | null): Promise<User> {
    // Try to find existing user
    let user = await this.findByFirebaseUid(firebaseUid);

    if (!user) {
      // Create new user if not found
      user = await this.create(firebaseUid, email, displayName || undefined);
    }

    return user;
  }

  /**
   * Update user profile and preferences
   */
  async update(userId: string, updates: Partial<User>): Promise<User | null> {
    // Map frontend fields to procedure parameters
    const params: UpdateUserParams = {
      p_user_id: userId,
      p_display_name: updates.nm || null,
      p_locale: updates.loc || null,
      p_email_preferences: updates.emlPref ? JSON.stringify(updates.emlPref) : null,
      p_ai_preferences: updates.aiPreferences ? JSON.stringify(updates.aiPreferences) : null,
      p_settings: null
    };

    await this.callProcedure<void, UpdateUserParams>('sp_update_user', params);

    const user = await this.findById(userId);

    if (user) {
      this.currentUser$.next(user);
      this.emit('user:updated', user);
    }

    return user;
  }

  /**
   * Update user settings
   */
  async updateSettings(userId: string, settings: Partial<Settings>): Promise<Settings> {
    const params: UpdateUserParams = {
      p_user_id: userId,
      p_display_name: null,
      p_locale: null,
      p_email_preferences: null,
      p_ai_preferences: null,
      p_settings: JSON.stringify(settings)
    };

    await this.callProcedure<void, UpdateUserParams>('sp_update_user', params);

    const updatedSettings = await this.loadSettings(userId);

    if (updatedSettings) {
      this.emit('settings:updated', updatedSettings);
    }

    return updatedSettings!;
  }

  /**
   * Load user settings into stream
   */
  async loadSettings(userId: string): Promise<Settings | null> {
    const results = await this.queryView<SettingsViewResult>('v_settings', { id: userId });

    if (results.length === 0) {
      this.settings$.next(null);
      return null;
    }

    const settings = results[0] as unknown as Settings;
    this.settings$.next(settings);

    return settings;
  }

  /**
   * Get current user from stream
   */
  getCurrentUser(): User | null {
    return this.currentUser$.value;
  }

  /**
   * Get current settings from stream
   */
  getCurrentSettings(): Settings | null {
    return this.settings$.value;
  }

  /**
   * Clear user data from streams
   */
  clearUser(): void {
    this.currentUser$.next(null);
    this.settings$.next(null);
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this.currentUser$.complete();
    this.settings$.complete();
  }
}

// Export singleton instance
export const userRepository = new UserRepository();