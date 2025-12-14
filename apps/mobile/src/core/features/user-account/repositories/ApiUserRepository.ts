/**
 * ApiUserRepository - API-based implementation of UserRepository
 */

import { UserRepository } from './UserRepository';
import { User } from '@my-eb-app/shared/types/budget-tracker';
import { User as FirebaseUser } from 'firebase/auth';
import { BehaviorSubject } from 'rxjs';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth, generateCorrelationId } from '@/services/api/fetchWithAuth';
import { AuthService } from '../services/AuthService';
import { StorageUtils } from '@/core/utils/StorageUtils';

export class ApiUserRepository implements UserRepository {
  private userSubject = new BehaviorSubject<User | null>(null);
  private currentUserId: string | null = null;

  public readonly user$ = this.userSubject.asObservable();

  /**
   * Make an authenticated API request
   */
  private async request<T>(
    method: string,
    path: string,
    body?: any,
  ): Promise<T> {
    const url = buildApiUrl(path);

    // Include attestation ID if present (for geo-blocking)
    const attestationId = await StorageUtils.get('attestationId');
    const headers: Record<string, string> = {};

    if (attestationId) {
      headers['X-Attestation-ID'] = attestationId;
    }

    // Use shared correlation ID for this request chain
    const correlationId = generateCorrelationId();

    const response = await fetchWithAuth(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      correlationId,
    });

    if (!response.ok) {
      const errorText = await response.text();

      // Try to parse error response as JSON
      let errorData: any;
      try {
        errorData = JSON.parse(errorText);
      } catch {
        // Not JSON, use raw text
      }

      // Handle 401 AUTH_INVALID by signing out (triggers redirect to login)
      if (response.status === 401) {
        if (errorData?.code === 'AUTH_INVALID' || errorData?.code === 'AUTH_REQUIRED') {
          console.log('[ApiUserRepository] Auth invalid, signing out user');
          // Sign out - this will trigger AuthContext to set user to null
          // which will cause PrivateRoute to redirect to login
          await AuthService.logout();
          // Don't throw - let the auth flow handle the redirect
          throw new Error('Session expired');
        }
      }

      // Handle 429 rate limiting (Cloud Armor returns HTML, not JSON)
      if (response.status === 429) {
        throw new Error('Too many requests. Please wait a moment and try again.');
      }

      // Handle 403 geo-blocking errors by signing out and storing error for LoginPage
      if (response.status === 403) {
        if (errorData?.code === 'GEO_BLOCKED_NEW_NON_US') {
          console.log('[ApiUserRepository] Geo-blocking: New signup from non-US location blocked');
          // Store error in Capacitor Preferences so LoginPage can display it
          await StorageUtils.set('geoBlockingError', JSON.stringify({
            code: 'GEO_BLOCKED_NEW_NON_US',
            message: 'New signups are only available from the United States',
            timestamp: Date.now()
          }));
          await AuthService.logout();
          throw new Error('New signups are only available from the United States. Your account has been removed.');
        } else if (errorData?.code === 'GEO_BLOCKED_EXISTING_NON_US') {
          console.log('[ApiUserRepository] Geo-blocking: Non-US account detected and removed');
          // Store error in Capacitor Preferences so LoginPage can display it
          await StorageUtils.set('geoBlockingError', JSON.stringify({
            code: 'GEO_BLOCKED_EXISTING_NON_US',
            message: 'Your account is not eligible for access',
            timestamp: Date.now()
          }));
          await AuthService.logout();
          throw new Error('Account not eligible for access. Your account has been removed.');
        }
      }

      // Generic error
      const errorMessage = errorData?.error || errorText;
      throw new Error(`API error: ${response.status} - ${errorMessage}`);
    }

    return response.json();
  }

  async setUser(_fbUser: FirebaseUser): Promise<void> {
    try {
      console.log('[ApiUserRepository] Calling /api/users/login with timezone header');
      // Call backend login endpoint to create/update user
      const user = await this.request<User>('POST', '/api/users/login');
      console.log('[ApiUserRepository] User logged in:', user.id);
      this.currentUserId = user.id;
      this.userSubject.next(user);
    } catch (error) {
      console.error('Failed to set user:', error);
      throw error;
    }
  }

  async getProfile(): Promise<User | null> {
    try {
      const profile = await this.request<User>('GET', '/api/users/profile');
      return profile;
    } catch (error) {
      console.error('Failed to get profile:', error);
      return null;
    }
  }

  async updateProfile(profile: Partial<User>): Promise<void> {
    try {
      const updated = await this.request<User>(
        'PUT',
        '/api/users/profile',
        profile,
      );
      this.userSubject.next(updated);
    } catch (error) {
      console.error('Failed to update profile:', error);
      throw error;
    }
  }

  async updateSettings(settings: Partial<import('@my-eb-app/shared/types/budget-tracker').Settings>): Promise<void> {
    try {
      await this.request<import('@my-eb-app/shared/types/budget-tracker').Settings>(
        'PATCH',
        '/api/users/settings',
        settings,
      );
      // Settings are managed separately in AppContext via refreshSettings()
      // Don't update user subject here
    } catch (error) {
      console.error('Failed to update settings:', error);
      throw error;
    }
  }

  async loadSettings(_userId: string): Promise<import('@my-eb-app/shared/types/budget-tracker').Settings | null> {
    try {
      const settings = await this.request<import('@my-eb-app/shared/types/budget-tracker').Settings>(
        'GET',
        `/api/users/settings`,
      );
      return settings;
    } catch (error) {
      console.error('Failed to load settings:', error);
      return null;
    }
  }

  async hardDelete(): Promise<void> {
    try {
      await this.request('DELETE', '/api/users/account');
      this.userSubject.next(null);
      this.currentUserId = null;
    } catch (error) {
      console.error('Failed to delete user:', error);
      throw error;
    }
  }

  // ============= USERNAME METHODS =============

  /**
   * Get the current user's username
   */
  async getUsername(): Promise<string | null> {
    try {
      const result = await this.request<{ username: string | null }>('GET', '/api/users/username');
      return result.username;
    } catch (error) {
      console.error('Failed to get username:', error);
      return null;
    }
  }

  /**
   * Check if a username is available
   */
  async checkUsernameAvailability(username: string): Promise<{ available: boolean; error?: string }> {
    try {
      return await this.request<{ available: boolean; error?: string }>(
        'GET',
        `/api/users/username/check/${encodeURIComponent(username)}`,
      );
    } catch (error) {
      console.error('Failed to check username availability:', error);
      return { available: false, error: 'Failed to check username' };
    }
  }

  /**
   * Set or update the user's username
   * Returns { success: true } if successful
   * Returns { success: false, error, code } if failed
   */
  async setUsername(username: string): Promise<{ success: boolean; error?: string; code?: string }> {
    try {
      const result = await this.request<{ username: string; success: boolean }>(
        'PUT',
        '/api/users/username',
        { username },
      );
      return { success: result.success };
    } catch (error) {
      // Parse error message for code
      let errorMessage = error instanceof Error ? error.message : 'Failed to save username';

      // Strip "API error: XXX - " prefix for cleaner user display
      errorMessage = errorMessage.replace(/^API error: \d+ - /, '');

      // Check for specific error codes in the message
      if (errorMessage.includes('Too many requests')) {
        return { success: false, error: 'Too many requests. Please wait a moment and try again.', code: 'RATE_LIMITED' };
      }
      if (errorMessage.includes('USERNAME_TAKEN') || errorMessage.includes('already taken')) {
        return { success: false, error: 'Username is already taken', code: 'USERNAME_TAKEN' };
      }
      if (errorMessage.includes('USERNAME_INAPPROPRIATE') || errorMessage.includes('inappropriate')) {
        return { success: false, error: 'Username contains inappropriate content', code: 'USERNAME_INAPPROPRIATE' };
      }
      if (errorMessage.includes('USERNAME_MONTHLY_LIMIT_EXCEEDED')) {
        return { success: false, error: 'Monthly username change limit reached. Please try again next month.', code: 'USERNAME_MONTHLY_LIMIT_EXCEEDED' };
      }

      return { success: false, error: errorMessage };
    }
  }

  async exists(): Promise<boolean> {
    try {
      const user = await this.request<User>('GET', '/api/users/profile');
      return !!user;
    } catch {
      return false;
    }
  }

  // ============= PROFILE METHODS =============

  /**
   * Get the current user's profile for editing
   */
  async getMyProfile(): Promise<{
    username: string | null;
    bio: string | null;
    avatar: string | null;
    displayName: string | null;
  }> {
    return this.request('GET', '/api/users/profile/me');
  }

  /**
   * Update the user's profile (username and/or bio)
   */
  async updateMyProfile(profile: { un?: string; bio?: string | null }): Promise<{ success: boolean; error?: string; code?: string }> {
    try {
      await this.request('PUT', '/api/users/profile/me', profile);
      return { success: true };
    } catch (error) {
      let errorMessage = error instanceof Error ? error.message : 'Failed to save profile';
      errorMessage = errorMessage.replace(/^API error: \d+ - /, '');

      // Parse error codes
      if (errorMessage.includes('USERNAME_TAKEN') || errorMessage.includes('already taken')) {
        return { success: false, error: 'Username is already taken', code: 'USERNAME_TAKEN' };
      }
      if (errorMessage.includes('USERNAME_INAPPROPRIATE') || errorMessage.includes('inappropriate')) {
        return { success: false, error: 'Username contains inappropriate content', code: 'USERNAME_INAPPROPRIATE' };
      }
      if (errorMessage.includes('BIO_INAPPROPRIATE')) {
        return { success: false, error: 'Bio contains inappropriate content', code: 'BIO_INAPPROPRIATE' };
      }
      if (errorMessage.includes('PROFILE_MONTHLY_LIMIT_EXCEEDED')) {
        return { success: false, error: 'Monthly profile update limit reached. Please try again next month.', code: 'PROFILE_MONTHLY_LIMIT_EXCEEDED' };
      }

      return { success: false, error: errorMessage };
    }
  }

  /**
   * Upload a new avatar image
   */
  async uploadAvatar(imageBlob: Blob): Promise<{ success: boolean; avatarUrl?: string; error?: string; code?: string }> {
    try {
      const url = buildApiUrl('/api/users/avatar');
      const formData = new FormData();
      formData.append('avatar', imageBlob, 'avatar.webp');

      const correlationId = generateCorrelationId();

      const response = await fetchWithAuth(url, {
        method: 'POST',
        body: formData,
        correlationId,
        // Don't set Content-Type - browser will set it with boundary for FormData
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = errorData.error || 'Failed to upload avatar';
        return {
          success: false,
          error: errorMessage,
          code: errorData.code,
        };
      }

      const result = await response.json();
      return { success: true, avatarUrl: result.avatarUrl };
    } catch (error) {
      console.error('Failed to upload avatar:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Failed to upload avatar' };
    }
  }

  /**
   * Delete the user's avatar
   */
  async deleteAvatar(): Promise<{ success: boolean; error?: string }> {
    try {
      await this.request('DELETE', '/api/users/avatar');
      return { success: true };
    } catch (error) {
      console.error('Failed to delete avatar:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Failed to delete avatar' };
    }
  }

  // ============= REPOSITORY INTERFACE METHODS =============

  generateId(): string {
    const timestamp = Date.now().toString(36);
    const randomStr = Math.random().toString(36).substring(2, 9);
    return `${timestamp}_${randomStr}`;
  }

  async getAll(): Promise<User[]> {
    // Users don't have a "getAll" - only get current user
    const user = this.userSubject.value;
    return user ? [user] : [];
  }

  async getById(id: string): Promise<User | null> {
    // Only allow getting current user
    if (id === this.currentUserId) {
      return this.userSubject.value;
    }
    return null;
  }

  async create(_item: User): Promise<void> {
    // Not used - setUser handles user creation
    throw new Error('Use setUser() instead of create()');
  }

  async update(item: Partial<User> & { id: string }): Promise<void> {
    await this.updateProfile(item);
  }

  async delete(_id: string): Promise<void> {
    await this.hardDelete();
  }

  dispose(): void {
    this.userSubject.complete();
  }
}