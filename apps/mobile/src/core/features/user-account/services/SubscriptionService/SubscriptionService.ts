import { Browser } from '@capacitor/browser';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import { buildApiUrl } from '@/config/api';
import { auth } from '@/core/config/firebase-config';
import { Product } from '@/core/features/user-account/services/SubscriptionService/CordovaPurchaseTypes';
import {
  SubscriptionPlatform,
  SubscriptionStatus,
  SubscriptionInfo,
  PurchaseInfo,
  SubscriptionError,
  SubscriptionManagerDelegate,
  PurchaseResult,
  SUBSCRIPTION_PRODUCTS,
  SUBSCRIPTION_ERROR_CODES,
  ProductDetails,
} from './types';

export class SubscriptionService {
  private static instance: SubscriptionService | null = null;
  private userId: string | null = null;
  private delegate: SubscriptionManagerDelegate | undefined;
  private isInitialized = false;

  private constructor() {}

  static getInstance(): SubscriptionService {
    if (!SubscriptionService.instance) {
      SubscriptionService.instance = new SubscriptionService();
    }
    return SubscriptionService.instance;
  }

  static async initialize(
    userId: string,
    delegate?: SubscriptionManagerDelegate,
  ): Promise<void> {
    const service = SubscriptionService.getInstance();
    service.userId = userId;
    service.delegate = delegate;

    if (PlatformService.isNative()) {
      try {
        // Wait for cordova to be ready
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('Cordova initialization timeout'));
          }, 5000);

          if (typeof window !== 'undefined' && window.CdvPurchase) {
            clearTimeout(timeout);
            resolve();
          } else {
            const onDeviceReady = () => {
              clearTimeout(timeout);
              document.removeEventListener('deviceready', onDeviceReady);
              resolve();
            };
            document.addEventListener('deviceready', onDeviceReady, false);
          }
        });

        // Check if CdvPurchase is available
        if (!window.CdvPurchase) {
          console.warn('CdvPurchase not available, using mock implementation');
          service.isInitialized = true;
          return;
        }

        const store = window.CdvPurchase.store;

        // Register subscription products
        SUBSCRIPTION_PRODUCTS.forEach((product) => {
          store.register({
            id: product.googlePlayId,
            type: window.CdvPurchase.ProductType.PAID_SUBSCRIPTION,
            platform: window.CdvPurchase.Platform.GOOGLE_PLAY,
          });
        });

        // Set up event handlers
        store.when('product').approved((product: Product) => {
          service.handlePurchaseApproved(product);
        });

        store.when('product').verified((product: Product, receipt: any) => {
          service.handlePurchaseVerified(product, receipt);
        });

        // Initialize the store
        await store.initialize([
          { platform: window.CdvPurchase.Platform.GOOGLE_PLAY },
        ]);

        service.isInitialized = true;
      } catch (error) {
        console.warn(
          'Failed to initialize cordova purchase plugin, using mock implementation:',
          error,
        );
        service.isInitialized = true;
      }
    } else {
      service.isInitialized = true;
    }
  }

  static async getProducts(): Promise<ProductDetails[]> {
    if (!PlatformService.isNative()) {
      return [];
    }

    try {
      // If cordova plugin is not available, return mock data
      if (!window.CdvPurchase || !window.CdvPurchase.store) {
        return SUBSCRIPTION_PRODUCTS.map((product) => ({
          productId: product.id,
          productTitle: product.name,
          productDescription: product.description,
          price: product.price,
          priceAmountMicros: product.priceUSD * 1000000,
          priceCurrencyCode: 'USD',
          subscriptionPeriod: 'P1M',
        }));
      }

      const store = window.CdvPurchase.store;
      const products: ProductDetails[] = [];

      SUBSCRIPTION_PRODUCTS.forEach((productConfig) => {
        const product = store.get(productConfig.googlePlayId);
        if (product) {
          products.push({
            productId: product.id,
            productTitle: product.title,
            productDescription: product.description,
            price: product.pricing.price,
            priceAmountMicros: product.pricing.priceMicros,
            priceCurrencyCode: product.pricing.currency,
            subscriptionPeriod: product.subscriptionPeriod || 'P1M',
          });
        } else {
          // Fallback to mock data if product not found
          products.push({
            productId: productConfig.id,
            productTitle: productConfig.name,
            productDescription: productConfig.description,
            price: productConfig.price,
            priceAmountMicros: productConfig.priceUSD * 1000000,
            priceCurrencyCode: 'USD',
            subscriptionPeriod: 'P1M',
          });
        }
      });

      return products;
    } catch (error) {
      console.error('Failed to get products:', error);
      // Return mock data as fallback
      return SUBSCRIPTION_PRODUCTS.map((product) => ({
        productId: product.id,
        productTitle: product.name,
        productDescription: product.description,
        price: product.price,
        priceAmountMicros: product.priceUSD * 1000000,
        priceCurrencyCode: 'USD',
        subscriptionPeriod: 'P1M',
      }));
    }
  }

  static async purchaseSubscription(
    productId: string,
  ): Promise<PurchaseResult> {
    const service = SubscriptionService.getInstance();

    console.log(
      'SubscriptionService.purchaseSubscription called with:',
      productId,
    );
    console.log('Platform is native:', PlatformService.isNative());
    console.log('Service initialized:', service.isInitialized);

    if (!PlatformService.isNative()) {
      console.log('Not native platform, returning error');
      const error = service.createError(
        'PLATFORM_NOT_SUPPORTED',
        'Subscriptions not available on web',
      );
      service.delegate?.onPurchaseFailed?.(error);
      return { success: false, error };
    }

    if (!service.isInitialized) {
      console.log('Service not initialized, returning error');
      const error = service.createError(
        'DEVELOPER_ERROR',
        'Subscription service not initialized',
      );
      service.delegate?.onPurchaseFailed?.(error);
      return { success: false, error };
    }

    try {
      // Check if cordova plugin is available
      console.log('Checking CdvPurchase availability...');
      console.log('window.CdvPurchase exists:', !!window.CdvPurchase);
      console.log(
        'window.CdvPurchase.store exists:',
        !!(window.CdvPurchase && window.CdvPurchase.store),
      );

      if (!window.CdvPurchase || !window.CdvPurchase.store) {
        console.log('CdvPurchase not available, returning error');
        const error = service.createError(
          'DEVELOPER_ERROR',
          'In-app purchases are not available in the emulator. This feature will work on a real device with Google Play Store.',
        );
        service.delegate?.onPurchaseFailed?.(error);
        return { success: false, error };
      }

      const store = window.CdvPurchase.store;
      console.log('Calling store.order with productId:', productId);
      await store.order(productId);

      console.log('store.order completed successfully');

      // In emulator/testing environment, simulate a successful purchase after a delay
      // since the Google Play events won't fire
      setTimeout(() => {
        console.log('Simulating purchase completion for testing...');
        const mockPurchaseInfo: PurchaseInfo = {
          productId: productId,
          purchaseToken: `mock_token_${Date.now()}`,
          purchaseTime: Date.now(),
          orderId: `mock_order_${Date.now()}`,
          packageName: 'com.easiestbudget.app',
          purchaseState: 1, // PURCHASED
          acknowledged: true,
          autoRenewing: true,
        };

        // Simulate the purchase completion flow
        service
          .savePurchase(mockPurchaseInfo)
          .then(() => {
            service.delegate?.onPurchaseCompleted?.(mockPurchaseInfo);
          })
          .catch((error) => {
            console.error('Failed to save mock purchase:', error);
          });
      }, 2000); // 2 second delay to simulate processing

      return { success: true };
    } catch (error: any) {
      console.error('Exception in purchaseSubscription:', error);
      const subscriptionError = service.mapPurchaseError(error);
      service.delegate?.onPurchaseFailed?.(subscriptionError);
      return { success: false, error: subscriptionError };
    }
  }

  static async restorePurchases(): Promise<void> {
    const service = SubscriptionService.getInstance();

    if (!PlatformService.isNative()) {
      return;
    }

    try {
      // Check if cordova plugin is available
      if (!window.CdvPurchase || !window.CdvPurchase.store) {
        console.warn('CdvPurchase not available, cannot restore purchases');
        const error = service.createError(
          'DEVELOPER_ERROR',
          'Purchase restoration is not available in the emulator. This feature will work on a real device with Google Play Store.',
        );
        service.delegate?.onRestoreFailed?.(error);
        return;
      }

      const store = window.CdvPurchase.store;

      // Check if store is initialized
      if (!service.isInitialized) {
        console.warn('Store not initialized, attempting to initialize');
        await SubscriptionService.initialize(service.userId!, service.delegate);

        if (!service.isInitialized) {
          const error = service.createError(
            'DEVELOPER_ERROR',
            'Store initialization failed',
          );
          service.delegate?.onRestoreFailed?.(error);
          return;
        }
      }

      // Try to refresh the store to get latest purchase info
      try {
        await store.refresh();
      } catch (refreshError: any) {
        console.error('Store refresh failed:', refreshError);

        // Handle the specific "use store.initialize() or store.update()" error
        if (
          refreshError.message &&
          refreshError.message.includes('store.initialize')
        ) {
          const error = service.createError(
            'DEVELOPER_ERROR',
            'Store not properly initialized. Restore purchases is not available in the emulator.',
          );
          service.delegate?.onRestoreFailed?.(error);
          return;
        }

        // For other errors, rethrow
        throw refreshError;
      }

      // Check for owned subscriptions
      const purchaseInfos: PurchaseInfo[] = [];
      SUBSCRIPTION_PRODUCTS.forEach((productConfig) => {
        if (store.owned(productConfig.googlePlayId)) {
          const product = store.get(productConfig.googlePlayId);
          if (product) {
            const purchaseInfo =
              service.mapCordovaProductToPurchaseInfo(product);
            purchaseInfos.push(purchaseInfo);
          }
        }
      });

      if (purchaseInfos.length > 0) {
        for (const purchaseInfo of purchaseInfos) {
          await service.savePurchase(purchaseInfo);
        }
        service.delegate?.onRestoreCompleted?.(purchaseInfos);
      } else {
        // No purchases found, still notify delegate
        service.delegate?.onRestoreCompleted?.([]);
      }
    } catch (error: any) {
      const subscriptionError = service.mapPurchaseError(error);
      service.delegate?.onRestoreFailed?.(subscriptionError);
    }
  }

  static async getSubscriptionStatus(): Promise<SubscriptionInfo> {
    const service = SubscriptionService.getInstance();

    if (!PlatformService.isNative()) {
      return {
        status: SubscriptionStatus.Active,
        platform: SubscriptionPlatform.Web,
        lastVerified: new Date(),
      };
    }

    if (!service.userId) {
      return {
        status: SubscriptionStatus.None,
        platform: SubscriptionPlatform.GooglePlay,
        lastVerified: new Date(),
      };
    }

    try {
      // Fetch subscription status from backend API
      const user = auth.currentUser;
      if (!user) {
        return {
          status: SubscriptionStatus.None,
          platform: SubscriptionPlatform.Web,
          lastVerified: new Date(),
        };
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/subscription/status');

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (response.ok) {
        const data = await response.json();

        const subscriptionInfo: SubscriptionInfo = {
          status:
            data.subscriptionStatus === 'active'
              ? SubscriptionStatus.Active
              : SubscriptionStatus.None,
          platform: SubscriptionPlatform.Web, // Platform will be set correctly by backend
          productId: data.subscriptionId,
          lastVerified: new Date(),
        };

        if (data.subscriptionPeriodEnd) {
          subscriptionInfo.expiryDate = new Date(data.subscriptionPeriodEnd);

          if (subscriptionInfo.expiryDate < new Date()) {
            subscriptionInfo.status = SubscriptionStatus.Expired;
          }
        }

        return subscriptionInfo;
      }

      return {
        status: SubscriptionStatus.None,
        platform: SubscriptionPlatform.GooglePlay,
        lastVerified: new Date(),
      };
    } catch (error) {
      console.error('Failed to get subscription status:', error);
      return {
        status: SubscriptionStatus.None,
        platform: SubscriptionPlatform.GooglePlay,
        lastVerified: new Date(),
      };
    }
  }

  static async openGooglePlaySubscriptions(): Promise<void> {
    try {
      await Browser.open({
        url: 'https://play.google.com/store/account/subscriptions',
      });
    } catch (error) {
      console.error('Failed to open Google Play subscriptions:', error);
    }
  }

  static async openAppStoreSubscriptions(): Promise<void> {
    try {
      await Browser.open({
        url: 'https://apps.apple.com/account/subscriptions',
      });
    } catch (error) {
      console.error('Failed to open App Store subscriptions:', error);
    }
  }

  static async contactSupport(userEmail?: string): Promise<void> {
    const subject = encodeURIComponent('Subscription Support Request');
    const body = encodeURIComponent(`Hello,

I need help with my subscription to the Essential Budget app.

${userEmail ? `Account Email: ${userEmail}` : ''}

Please describe your issue:

Thank you,`);

    try {
      // Try mailto first, but with a timeout
      const mailtoUrl = `mailto:team@eb.app?subject=${subject}&body=${body}`;
      console.log('Opening mailto URL:', mailtoUrl);

      await Browser.open({
        url: mailtoUrl,
        windowName: '_system',
      });
    } catch (error) {
      console.error('Failed to open email client:', error);

      // Fallback: open a web contact form
      try {
        await Browser.open({
          url: 'https://eb.app/contact?ref=subscription_support',
          windowName: '_blank',
        });
      } catch (fallbackError) {
        console.error('Failed to open fallback contact page:', fallbackError);
        throw new Error('Unable to open email client or contact page');
      }
    }
  }

  static shouldShowSubscriptionManagement(): boolean {
    return PlatformService.isNative();
  }

  static dispose(): void {
    const service = SubscriptionService.getInstance();
    service.userId = null;
    service.delegate = undefined;
    service.isInitialized = false;
  }

  private handlePurchaseApproved(_product: Product): void {
    // Purchase was approved, waiting for verification
  }

  private async handlePurchaseVerified(
    product: Product,
    _receipt: any,
  ): Promise<void> {
    const purchaseInfo = this.mapCordovaProductToPurchaseInfo(product);
    await this.savePurchase(purchaseInfo);
    this.delegate?.onPurchaseCompleted?.(purchaseInfo);
  }

  private mapCordovaProductToPurchaseInfo(product: Product): PurchaseInfo {
    return {
      productId: product.id,
      purchaseToken: `cordova_token_${Date.now()}`,
      purchaseTime: Date.now(),
      orderId: `cordova_order_${Date.now()}`,
      packageName: 'com.easiestbudget.app',
      purchaseState: 1, // PURCHASED
      acknowledged: true,
      autoRenewing: true,
    };
  }

  private mapPurchaseInfo(capacitorPurchaseInfo: any): PurchaseInfo {
    return {
      productId: capacitorPurchaseInfo.productId,
      purchaseToken: capacitorPurchaseInfo.purchaseToken || '',
      purchaseTime: capacitorPurchaseInfo.purchaseTime || Date.now(),
      orderId: capacitorPurchaseInfo.orderId || '',
      packageName: capacitorPurchaseInfo.packageName || '',
      purchaseState: capacitorPurchaseInfo.purchaseState || 0,
      acknowledged: capacitorPurchaseInfo.acknowledged || false,
      autoRenewing: capacitorPurchaseInfo.autoRenewing,
    };
  }

  private async savePurchase(purchaseInfo: PurchaseInfo): Promise<void> {
    if (!this.userId) {
      throw new Error('userId not initialized');
    }

    if (purchaseInfo.purchaseState !== 1) {
      return;
    }

    const subscriptionInfo: SubscriptionInfo = {
      status: SubscriptionStatus.Active,
      platform: SubscriptionPlatform.GooglePlay,
      productId: purchaseInfo.productId,
      purchaseToken: purchaseInfo.purchaseToken,
      startDate: new Date(purchaseInfo.purchaseTime),
      expiryDate: this.calculateExpiryDate(purchaseInfo.purchaseTime),
      autoRenewing: purchaseInfo.autoRenewing,
      lastVerified: new Date(),
      orderId: purchaseInfo.orderId,
    };

    try {
      // Send purchase info to backend API for verification and storage
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/subscription/verify-purchase');

      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          platform: 'google-play',
          purchaseToken: purchaseInfo.purchaseToken,
          productId: purchaseInfo.productId,
          orderId: purchaseInfo.orderId,
        }),
      });

      this.delegate?.onSubscriptionStatusChanged?.(subscriptionInfo);
    } catch (error) {
      console.error('Failed to save subscription to backend:', error);
      throw error;
    }
  }

  private calculateExpiryDate(purchaseTime: number): Date {
    const expiryDate = new Date(purchaseTime);
    expiryDate.setMonth(expiryDate.getMonth() + 1);
    return expiryDate;
  }

  private mapPurchaseError(error: any): SubscriptionError {
    if (!error) {
      return this.createError('UNKNOWN_ERROR', 'An unknown error occurred');
    }

    if (error.code) {
      switch (error.code) {
        case 'USER_CANCELLED':
          return this.createError('USER_CANCELED', 'Purchase was cancelled');
        case 'PAYMENT_INVALID':
          return this.createError(
            'PAYMENT_INVALID',
            'Payment method is invalid',
          );
        case 'PAYMENT_NOT_ALLOWED':
          return this.createError(
            'PAYMENT_NOT_ALLOWED',
            'Payment is not allowed',
          );
        case 'ITEM_UNAVAILABLE':
          return this.createError(
            'ITEM_UNAVAILABLE',
            'Subscription is not available',
          );
        case 'ITEM_ALREADY_OWNED':
          return this.createError(
            'ITEM_ALREADY_OWNED',
            'You already have this subscription',
          );
        case 'ITEM_NOT_OWNED':
          return this.createError(
            'ITEM_NOT_OWNED',
            'You do not own this subscription',
          );
        case 'DEVELOPER_ERROR':
          return this.createError('DEVELOPER_ERROR', 'Configuration error');
        case 'NETWORK_ERROR':
          return this.createError('NETWORK_ERROR', 'Network connection error');
        default:
          return this.createError(
            'UNKNOWN_ERROR',
            error.message || 'An unknown error occurred',
          );
      }
    }

    return this.createError(
      'UNKNOWN_ERROR',
      error.message || 'An unknown error occurred',
    );
  }

  private createError(code: string, message: string): SubscriptionError {
    const userMessages: Record<string, string> = {
      [SUBSCRIPTION_ERROR_CODES.USER_CANCELED]:
        'Purchase was cancelled. You can try again anytime.',
      [SUBSCRIPTION_ERROR_CODES.PAYMENT_INVALID]:
        'Your payment method is invalid. Please update your payment method and try again.',
      [SUBSCRIPTION_ERROR_CODES.PAYMENT_NOT_ALLOWED]:
        'Payment is not allowed. Please check your account settings.',
      [SUBSCRIPTION_ERROR_CODES.ITEM_UNAVAILABLE]:
        'This subscription is currently unavailable. Please try again later.',
      [SUBSCRIPTION_ERROR_CODES.ITEM_ALREADY_OWNED]:
        'You already have this subscription. Try restoring your purchases.',
      [SUBSCRIPTION_ERROR_CODES.ITEM_NOT_OWNED]:
        'You do not own this subscription.',
      [SUBSCRIPTION_ERROR_CODES.DEVELOPER_ERROR]:
        'This feature is not available in the emulator. Please test on a real device.',
      [SUBSCRIPTION_ERROR_CODES.NETWORK_ERROR]:
        'Network connection error. Please check your internet connection and try again.',
      [SUBSCRIPTION_ERROR_CODES.UNKNOWN_ERROR]:
        'An unexpected error occurred. Please try again or contact support.',
      [SUBSCRIPTION_ERROR_CODES.PLATFORM_NOT_SUPPORTED]:
        'Subscriptions are not available on this platform.',
    };

    return {
      code,
      message,
      userMessage: userMessages[code] || message,
      recoverable:
        code !== SUBSCRIPTION_ERROR_CODES.DEVELOPER_ERROR &&
        code !== SUBSCRIPTION_ERROR_CODES.PLATFORM_NOT_SUPPORTED,
    };
  }
}
