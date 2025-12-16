/**
 * UGCConsentApiService - Handles UGC (User Generated Content) consent API operations
 *
 * Used for Google Play UGC compliance - users must accept community content
 * disclaimer before viewing public budgets, shared budgets, themes, or icons.
 */

import { ApiClient } from '../ApiClient';

interface UGCConsentStatusResponse {
  hasAccepted: boolean;
}

interface UGCConsentAcceptResponse {
  success: boolean;
  message: string;
}

export class UGCConsentApiService {
  private static instance: UGCConsentApiService;
  private apiClient = ApiClient.getInstance();

  private constructor() {}

  static getInstance(): UGCConsentApiService {
    if (!UGCConsentApiService.instance) {
      UGCConsentApiService.instance = new UGCConsentApiService();
    }
    return UGCConsentApiService.instance;
  }

  /**
   * Check if user has accepted UGC consent
   */
  async checkConsent(): Promise<boolean> {
    try {
      const response = await this.apiClient.request<UGCConsentStatusResponse>(
        'GET',
        '/api/users/ugc-consent',
      );
      return response.hasAccepted;
    } catch (error) {
      console.error('[UGCConsentApiService] Failed to check consent:', error);
      // Default to false on error - will show consent dialog
      return false;
    }
  }

  /**
   * Record user's acceptance of UGC consent
   */
  async acceptConsent(): Promise<void> {
    await this.apiClient.request<UGCConsentAcceptResponse>(
      'POST',
      '/api/users/ugc-consent',
    );
  }
}

// Export singleton instance
export const ugcConsentApi = UGCConsentApiService.getInstance();
