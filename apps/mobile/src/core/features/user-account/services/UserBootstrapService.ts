import { PlatformService } from '@/core/features/platform/services/PlatformService';
import {
  SubscriptionInfo,
  SubscriptionPlatform,
  SubscriptionStatus,
} from './SubscriptionService/types';
import { ApiClient } from '@/services/api/ApiClient';
import type { Settings } from '@my-eb-app/shared/types/budget-tracker';

export interface BootstrapAiQuota {
  percentUsed: number;
  usedCents: number;
  limitCents: number;
  remainingCents: number;
}

export interface BootstrapSubscriptionResponse {
  subscriptionStatus?: string;
  subscriptionTier?: string;
  isPremium: boolean;
  subscriptionId?: string | null;
  subscriptionPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  receivedSignupCredits?: boolean;
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string | null;
}

interface UserBootstrapResponse {
  username: string | null;
  settings: Settings;
  aiQuota: BootstrapAiQuota;
  subscription: BootstrapSubscriptionResponse;
}

export interface UserBootstrapData {
  username: string | null;
  settings: Settings;
  aiQuota: BootstrapAiQuota;
  subscriptionInfo: SubscriptionInfo;
  /**
   * Raw backend subscription payload. Exposed so the module-level
   * subscriptionService singleton (subscription/services/SubscriptionService)
   * can hydrate from the bootstrap instead of firing its own
   * `/api/subscription/status` request on login.
   */
  subscription: BootstrapSubscriptionResponse;
}

function mapSubscriptionInfo(
  subscription: BootstrapSubscriptionResponse,
): SubscriptionInfo {
  const platform = PlatformService.isNative()
    ? SubscriptionPlatform.GooglePlay
    : SubscriptionPlatform.Web;

  const info: SubscriptionInfo = {
    status: subscription.isPremium
      ? SubscriptionStatus.Active
      : SubscriptionStatus.None,
    platform,
    productId: subscription.subscriptionId ?? undefined,
    lastVerified: new Date(),
  };

  if (subscription.subscriptionPeriodEnd) {
    info.expiryDate = new Date(subscription.subscriptionPeriodEnd);

    if (info.expiryDate < new Date() && !subscription.manualPremiumOverride) {
      info.status = SubscriptionStatus.Expired;
    }
  }

  return info;
}

export class UserBootstrapService {
  private static cachedUserId: string | null = null;
  private static cachedData: UserBootstrapData | null = null;
  private static inFlight: Promise<UserBootstrapData> | null = null;

  static async load(userId: string): Promise<UserBootstrapData> {
    if (this.cachedUserId === userId && this.cachedData) {
      return this.cachedData;
    }

    if (this.cachedUserId === userId && this.inFlight) {
      return this.inFlight;
    }

    this.cachedUserId = userId;
    this.cachedData = null;

    this.inFlight = (async () => {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<UserBootstrapResponse>(
        'GET',
        '/api/users/bootstrap',
      );

      const data: UserBootstrapData = {
        username: response.username,
        settings: response.settings ?? {},
        aiQuota: response.aiQuota,
        subscriptionInfo: mapSubscriptionInfo(response.subscription),
        subscription: response.subscription,
      };

      this.cachedData = data;
      return data;
    })();

    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }

  static getCached(userId: string): UserBootstrapData | null {
    if (this.cachedUserId !== userId) {
      return null;
    }

    return this.cachedData;
  }

  static updateCached(
    userId: string,
    updater: (current: UserBootstrapData | null) => UserBootstrapData | null,
  ): void {
    if (this.cachedUserId !== userId) {
      return;
    }

    this.cachedData = updater(this.cachedData);
  }

  static clear(): void {
    this.cachedUserId = null;
    this.cachedData = null;
    this.inFlight = null;
  }
}
