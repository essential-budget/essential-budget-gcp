import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';

export interface ConsentRecord {
  userId: string;
  termsAccepted: boolean;
  termsVersion: string;
  termsAcceptedAt: number;
  privacyAccepted: boolean;
  privacyVersion: string;
  privacyAcceptedAt: number;
  isOver18: boolean;
  ageVerifiedAt: number;
  ipAddress?: string;
  bankUploadConsent?: boolean;
  bankUploadConsentAt?: number;
  aiFeatureConsent?: boolean;
  aiFeatureConsentAt?: number;
  analyticsConsent?: boolean;
  dataSharingConsent?: boolean;
  createdAt: number;
  updatedAt: number;
}

class ConsentManagerService {
  private readonly COLLECTION = 'legal_consents';
  private readonly TERMS_VERSION = '1.0';
  private readonly PRIVACY_VERSION = '1.0';

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  /**
   * Records initial consent during signup/login
   */
  async recordInitialConsent(
    userId: string,
    termsAccepted: boolean,
    privacyAccepted: boolean,
    isOver18: boolean
  ): Promise<void> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/legal/consent');

      await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
        body: JSON.stringify({
          analyticsConsent: termsAccepted,
          marketingConsent: privacyAccepted,
          dataSharingConsent: isOver18,
        }),
      });
    } catch (error) {
      console.error('Error recording consent:', error);
      throw error;
    }
  }

  /**
   * Records bank upload consent
   */
  async recordBankUploadConsent(userId: string): Promise<void> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/legal/consent');

      await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
        body: JSON.stringify({
          dataSharingConsent: true, // Use data sharing for bank upload
        }),
      });
    } catch (error) {
      console.error('Error recording bank upload consent:', error);
      throw error;
    }
  }

  /**
   * Records AI feature consent (premium users only)
   */
  async recordAIFeatureConsent(userId: string): Promise<void> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/legal/consent');

      await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
        body: JSON.stringify({
          analyticsConsent: true, // Use analytics for AI features
        }),
      });
    } catch (error) {
      console.error('Error recording AI feature consent:', error);
      throw error;
    }
  }

  /**
   * Checks if user has given consent for bank uploads
   */
  async hasBankUploadConsent(userId: string): Promise<boolean> {
    try {
      const record = await this.getConsentRecord(userId);
      return record?.dataSharingConsent || false;
    } catch (error) {
      console.error('Error checking bank upload consent:', error);
      return false;
    }
  }

  /**
   * Checks if user has given consent for AI features
   */
  async hasAIFeatureConsent(userId: string): Promise<boolean> {
    try {
      const record = await this.getConsentRecord(userId);
      return record?.analyticsConsent || false;
    } catch (error) {
      console.error('Error checking AI feature consent:', error);
      return false;
    }
  }

  /**
   * Gets consent record for a user
   */
  async getConsentRecord(userId: string): Promise<ConsentRecord | null> {
    try {
      const user = auth.currentUser;
      if (!user) {
        return null;
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/legal/consent');

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },
      });

      if (!response.ok) {
        return null;
      }

      const data = await response.json();

      // Map API response to ConsentRecord format
      return {
        userId: data.userId,
        termsAccepted: data.analyticsConsent || false,
        termsVersion: this.TERMS_VERSION,
        termsAcceptedAt: data.createdAt ? new Date(data.createdAt).getTime() : Date.now(),
        privacyAccepted: data.marketingConsent || false,
        privacyVersion: this.PRIVACY_VERSION,
        privacyAcceptedAt: data.createdAt ? new Date(data.createdAt).getTime() : Date.now(),
        isOver18: data.dataSharingConsent || false,
        ageVerifiedAt: data.createdAt ? new Date(data.createdAt).getTime() : Date.now(),
        bankUploadConsent: data.dataSharingConsent,
        bankUploadConsentAt: data.updatedAt ? new Date(data.updatedAt).getTime() : undefined,
        aiFeatureConsent: data.analyticsConsent,
        aiFeatureConsentAt: data.updatedAt ? new Date(data.updatedAt).getTime() : undefined,
        createdAt: data.createdAt ? new Date(data.createdAt).getTime() : Date.now(),
        updatedAt: data.updatedAt ? new Date(data.updatedAt).getTime() : Date.now(),
      };
    } catch (error) {
      console.error('Error getting consent record:', error);
      return null;
    }
  }

  /**
   * Gets a hashed version of the user's IP address for audit purposes
   * Note: This is a placeholder - actual implementation would need
   * to get real IP from server-side
   */
  private async getHashedIP(): Promise<string> {
    // In production, this should be done server-side
    // For now, return a placeholder
    return 'hashed_ip_placeholder';
  }
}

export const ConsentManager = new ConsentManagerService();