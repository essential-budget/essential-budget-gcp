import { SubscriptionInfo, SubscriptionStatus } from '../types/subscription';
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

type UserBootstrapListener = (
  userId: string | null,
  data: UserBootstrapData | null,
) => void;

interface LoadOptions {
  forceRefresh?: boolean;
}

function mapSubscriptionInfo(
  subscription: BootstrapSubscriptionResponse,
): SubscriptionInfo {
  const info: SubscriptionInfo = {
    status: subscription.isPremium
      ? SubscriptionStatus.Active
      : SubscriptionStatus.None,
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
  private static requestGeneration = 0;
  private static listeners = new Set<UserBootstrapListener>();

  private static notify(): void {
    for (const listener of this.listeners) {
      listener(this.cachedUserId, this.cachedData);
    }
  }

  static async load(
    userId: string,
    options: LoadOptions = {},
  ): Promise<UserBootstrapData> {
    const sameUser = this.cachedUserId === userId;

    if (sameUser && this.cachedData && !options.forceRefresh) {
      return this.cachedData;
    }

    if (sameUser && this.inFlight && !options.forceRefresh) {
      return this.inFlight;
    }

    if (!sameUser) {
      this.cachedUserId = userId;
      this.cachedData = null;
    }

    const requestGeneration = ++this.requestGeneration;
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

      if (
        this.requestGeneration === requestGeneration &&
        this.cachedUserId === userId
      ) {
        this.cachedData = data;
        this.notify();
      }
      return data;
    })();

    const request = this.inFlight;

    try {
      return await request;
    } finally {
      if (this.inFlight === request) {
        this.inFlight = null;
      }
    }
  }

  static async refresh(userId: string): Promise<UserBootstrapData> {
    return this.load(userId, { forceRefresh: true });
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
    this.notify();
  }

  static subscribe(listener: UserBootstrapListener): () => void {
    this.listeners.add(listener);
    listener(this.cachedUserId, this.cachedData);

    return () => {
      this.listeners.delete(listener);
    };
  }

  static clear(): void {
    this.requestGeneration += 1;
    this.cachedUserId = null;
    this.cachedData = null;
    this.inFlight = null;
    this.notify();
  }
}
