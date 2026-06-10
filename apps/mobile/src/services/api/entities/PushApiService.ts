/**
 * PushApiService - FCM token lifecycle and notification alert preferences
 *
 * Preferences control ALERTS only (in-app toast, OS push); they never hide
 * rows from the notifications page or the unread badge.
 */

import { ApiClient } from '../ApiClient';
import type {
  NotificationPrefs,
  UpdateNotificationPrefs,
  PushPlatform,
} from '@my-eb-app/shared/schemas';

export class PushApiService {
  private static instance: PushApiService;
  private client = ApiClient.getInstance();

  private constructor() {}

  static getInstance(): PushApiService {
    if (!PushApiService.instance) {
      PushApiService.instance = new PushApiService();
    }
    return PushApiService.instance;
  }

  /**
   * Register (or refresh) this device's FCM token. Idempotent; called on
   * explicit enable and on app start while permission is granted (FCM
   * rotates tokens).
   */
  async registerToken(
    token: string,
    platform: PushPlatform = 'web',
  ): Promise<void> {
    await this.client.request<{ success: boolean }>(
      'POST',
      '/api/push/tokens',
      {
        token,
        platform,
      },
    );
  }

  /** Remove this device's token (explicit unsubscribe). */
  async deleteToken(token: string): Promise<void> {
    await this.client.request<{ success: boolean; deleted: boolean }>(
      'DELETE',
      '/api/push/tokens',
      { token },
    );
  }

  /** Current alert preferences (server returns defaults when unset). */
  async getPrefs(): Promise<NotificationPrefs> {
    return this.client.request<NotificationPrefs>(
      'GET',
      '/api/notifications/prefs',
    );
  }

  /** Partial update of alert preferences; returns the updated prefs. */
  async updatePrefs(
    updates: UpdateNotificationPrefs,
  ): Promise<NotificationPrefs> {
    return this.client.request<NotificationPrefs>(
      'PUT',
      '/api/notifications/prefs',
      updates,
    );
  }
}

export const pushApi = PushApiService.getInstance();
