/**
 * ApiUserRepository - API-based implementation of UserRepository
 */

import { UserRepository } from './UserRepository';
import { User } from '@my-eb-app/shared/types/budget-tracker';
import { User as FirebaseUser } from 'firebase/auth';
import { BehaviorSubject, Observable } from 'rxjs';
import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import { AuthService } from '../services/AuthService';
import { StorageUtils } from '@/core/utils/StorageUtils';

export class ApiUserRepository implements UserRepository {
  private userSubject = new BehaviorSubject<User | null>(null);
  private currentUserId: string | null = null;

  public readonly user$ = this.userSubject.asObservable();

  /**
   * Get the current authentication token
   */
  private async getAuthToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Not authenticated');
    }
    return user.getIdToken();
  }

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      console.log('[ApiUserRepository] Detected timezone:', timezone);
      return timezone;
    } catch (error) {
      console.error('[ApiUserRepository] Failed to detect timezone:', error);
      return 'UTC';
    }
  }

  /**
   * Make an authenticated API request
   */
  private async request<T>(
    method: string,
    path: string,
    body?: any,
  ): Promise<T> {
    const token = await this.getAuthToken();
    const url = buildApiUrl(path);

    // Include attestation ID if present (for geo-blocking)
    const attestationId = await StorageUtils.get('attestationId');
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Timezone': this.getUserTimezone(),
    };

    if (attestationId) {
      headers['X-Attestation-ID'] = attestationId;
    }

    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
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

  async setUser(fbUser: FirebaseUser): Promise<void> {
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

  async loadSettings(userId: string): Promise<import('@my-eb-app/shared/types/budget-tracker').Settings | null> {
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
      await this.request('DELETE', '/api/users/cascade');
      this.userSubject.next(null);
      this.currentUserId = null;
    } catch (error) {
      console.error('Failed to delete user:', error);
      throw error;
    }
  }

  async exists(): Promise<boolean> {
    try {
      const user = await this.request<User>('GET', '/api/users/profile');
      return !!user;
    } catch (error) {
      return false;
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

  async create(item: User): Promise<void> {
    // Not used - setUser handles user creation
    throw new Error('Use setUser() instead of create()');
  }

  async update(item: Partial<User> & { id: string }): Promise<void> {
    await this.updateProfile(item);
  }

  async delete(id: string): Promise<void> {
    await this.hardDelete();
  }

  dispose(): void {
    this.userSubject.complete();
  }
}