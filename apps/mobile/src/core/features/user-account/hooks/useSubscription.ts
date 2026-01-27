import { useState, useEffect, useCallback, useMemo } from 'react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import {
  SubscriptionInfo,
  SubscriptionStatus,
  SubscriptionError,
  PurchaseInfo,
  SubscriptionManagerDelegate,
  ProductDetails,
} from '@/core/features/user-account/services/SubscriptionService/types';
import { SubscriptionService } from '@/core/features/user-account/services/SubscriptionService/SubscriptionService';
import { useApp } from '../../app/contexts/AppContext';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

interface UseSubscriptionResult {
  subscriptionInfo: SubscriptionInfo | null;
  products: ProductDetails[];
  isLoading: boolean;
  isPurchasing: boolean;
  isRestoring: boolean;
  hasActiveSubscription: boolean;
  canAccessPremiumFeatures: boolean;
  purchaseSubscription: (productId: string) => Promise<void>;
  restorePurchases: () => Promise<void>;
  refreshSubscriptionStatus: () => Promise<void>;
  openSubscriptionManagement: () => Promise<void>;
  contactSupport: () => Promise<void>;
  error: SubscriptionError | null;
}

export const useSubscription = (): UseSubscriptionResult => {
  const [subscriptionInfo, setSubscriptionInfo] =
    useState<SubscriptionInfo | null>(null);
  const [products, setProducts] = useState<ProductDetails[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [error, setError] = useState<SubscriptionError | null>(null);
  const { present: presentToast } = useAppToast();
  const { user } = useAuth();
  const { isMobile } = useApp();

  const hasActiveSubscription =
    subscriptionInfo?.status === SubscriptionStatus.Active;
  const canAccessPremiumFeatures = hasActiveSubscription;

  const delegate: SubscriptionManagerDelegate = useMemo(
    () => ({
      onSubscriptionStatusChanged: (info: SubscriptionInfo) => {
        setSubscriptionInfo(info);
        presentToast({
          message: 'Subscription status updated',
          duration: 2000,
          color: 'success',
        });
      },
      onPurchaseCompleted: (_purchaseInfo: PurchaseInfo) => {
        setIsPurchasing(false);
        presentToast({
          message: 'Purchase completed successfully!',
          duration: 3000,
          color: 'success',
        });
      },
      onPurchaseFailed: (error: SubscriptionError) => {
        setIsPurchasing(false);
        setError(error);
        if (error.code !== 'user_canceled') {
          presentToast({
            message: error.userMessage,
            duration: 4000,
            color: 'danger',
          });
        }
      },
      onRestoreCompleted: (subscriptions: PurchaseInfo[]) => {
        setIsRestoring(false);
        const message =
          subscriptions.length > 0
            ? `Restored ${subscriptions.length} subscription(s)`
            : 'No subscriptions found to restore';
        presentToast({
          message,
          duration: 3000,
          color: subscriptions.length > 0 ? 'success' : 'warning',
        });
      },
      onRestoreFailed: (error: SubscriptionError) => {
        setIsRestoring(false);
        setError(error);
        presentToast({
          message: error.userMessage,
          duration: 4000,
          color: 'danger',
        });
      },
    }),
    [presentToast],
  );

  const initializeSubscriptionService = useCallback(async () => {
    if (!user?.uid) return;

    try {
      setIsLoading(true);
      setError(null);

      await SubscriptionService.initialize(user.uid, delegate);

      const [status, productList] = await Promise.all([
        SubscriptionService.getSubscriptionStatus(),
        SubscriptionService.getProducts(),
      ]);

      setSubscriptionInfo(status);
      setProducts(productList);
    } catch (error: any) {
      console.error('Failed to initialize subscription service:', error);
      setError({
        code: 'initialization_error',
        message: 'Failed to initialize subscription service',
        userMessage:
          'Unable to load subscription information. Please try again.',
        recoverable: true,
      });
    } finally {
      setIsLoading(false);
    }
  }, [user?.uid, delegate]);

  const purchaseSubscription = useCallback(
    async (productId: string) => {
      if (isPurchasing || !user?.uid) return;

      setIsPurchasing(true);
      setError(null);

      try {
        const result =
          await SubscriptionService.purchaseSubscription(productId);

        if (!result.success && result.error) {
          setIsPurchasing(false);
          setError(result.error);
          presentToast({
            message: result.error.userMessage,
            duration: 4000,
            color: 'danger',
          });
        } else if (result.success) {
          // Don't stop loading immediately - let the mock purchase completion handle it
          presentToast({
            message: 'Processing purchase...',
            duration: 2000,
            color: 'primary',
          });
        }
      } catch (error: any) {
        setIsPurchasing(false);
        console.error('Purchase failed with exception:', error);

        const errorMessage =
          error?.message || error?.toString() || 'Unknown error';
        presentToast({
          message: `Purchase failed: ${errorMessage}`,
          duration: 4000,
          color: 'danger',
        });

        const subscriptionError = {
          code: 'purchase_error',
          message: errorMessage,
          userMessage: `Purchase failed: ${errorMessage}`,
          recoverable: true,
        };

        setError(subscriptionError);
      }
    },
    [isPurchasing, user?.uid, presentToast],
  );

  const restorePurchases = useCallback(async () => {
    if (isRestoring || !user?.uid) return;

    setIsRestoring(true);
    setError(null);

    try {
      await SubscriptionService.restorePurchases();

      // Always clear the restoring state after the service call completes
      // The delegate callbacks will handle showing success/failure messages
      setIsRestoring(false);
    } catch (error: any) {
      setIsRestoring(false);
      console.error('Restore failed:', error);

      // Create a generic error for unexpected failures
      const subscriptionError = {
        code: 'restore_error',
        message: 'Restore failed unexpectedly',
        userMessage: 'Restore failed. Please try again.',
        recoverable: true,
      };

      setError(subscriptionError);
      presentToast({
        message: subscriptionError.userMessage,
        duration: 4000,
        color: 'danger',
      });
    }
  }, [isRestoring, user?.uid, presentToast]);

  const refreshSubscriptionStatus = useCallback(async () => {
    if (!user?.uid) return;

    try {
      setError(null);
      const status = await SubscriptionService.getSubscriptionStatus();
      setSubscriptionInfo(status);

      presentToast({
        message: 'Subscription status refreshed',
        duration: 2000,
        color: 'success',
      });
    } catch (error: any) {
      console.error('Failed to refresh subscription status:', error);
      setError({
        code: 'refresh_error',
        message: 'Failed to refresh subscription status',
        userMessage: 'Unable to refresh subscription status. Please try again.',
        recoverable: true,
      });
    }
  }, [user?.uid, presentToast]);

  const openSubscriptionManagement = useCallback(async () => {
    if (!SubscriptionService.shouldShowSubscriptionManagement()) {
      return;
    }

    try {
      if (isMobile) {
        await SubscriptionService.openGooglePlaySubscriptions();
      } else {
        await SubscriptionService.openGooglePlaySubscriptions();
      }
    } catch (error: any) {
      console.error('Failed to open subscription management:', error);
      presentToast({
        message: 'Unable to open subscription management',
        duration: 3000,
        color: 'danger',
      });
    }
  }, [isMobile, presentToast]);

  const contactSupport = useCallback(async () => {
    try {
      await SubscriptionService.contactSupport(user?.email || undefined);
    } catch (error: any) {
      console.error('Failed to contact support:', error);
      presentToast({
        message: 'Unable to open email client or contact page',
        duration: 3000,
        color: 'warning',
      });
    }
  }, [user?.email, presentToast]);

  useEffect(() => {
    if (user?.uid) {
      initializeSubscriptionService();
    } else {
      setSubscriptionInfo(null);
      setProducts([]);
      setIsLoading(false);
      setError(null);
    }

    return () => {
      if (user?.uid) {
        SubscriptionService.dispose();
      }
    };
  }, [user?.uid, initializeSubscriptionService]);

  // Subscribe to SSE events for real-time subscription updates
  useEffect(() => {
    if (!user?.uid) return;

    const handleSubscriptionChange = async () => {
      // Re-fetch subscription status when SSE event arrives
      // This handles subscription cancellation, renewal, etc.
      console.info('[Subscription] SSE update received, refreshing status');
      try {
        const status = await SubscriptionService.getSubscriptionStatus();
        setSubscriptionInfo(status);
      } catch (err) {
        console.error('[Subscription] Failed to refresh on SSE event:', err);
      }
    };

    const unsubscribe = dataSyncSSE.subscribe('subscription', handleSubscriptionChange);

    return () => {
      unsubscribe();
    };
  }, [user?.uid]);

  // Refresh subscription status when tab becomes visible
  // This ensures UI is up-to-date even if SSE events were missed
  // (e.g., tab was hidden > 5 min and pending events expired)
  useEffect(() => {
    if (!user?.uid) return;

    const handleVisibilityChange = async () => {
      if (!document.hidden) {
        console.info('[Subscription] Tab became visible, refreshing status');
        try {
          const status = await SubscriptionService.getSubscriptionStatus();
          setSubscriptionInfo(status);
        } catch (err) {
          console.error('[Subscription] Failed to refresh on visibility change:', err);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [user?.uid]);

  useEffect(() => {
    return () => {
      SubscriptionService.dispose();
    };
  }, []);

  return {
    subscriptionInfo,
    products,
    isLoading,
    isPurchasing,
    isRestoring,
    hasActiveSubscription,
    canAccessPremiumFeatures,
    purchaseSubscription,
    restorePurchases,
    refreshSubscriptionStatus,
    openSubscriptionManagement,
    contactSupport,
    error,
  };
};
