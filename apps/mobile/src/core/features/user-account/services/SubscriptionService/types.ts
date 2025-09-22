import { Timestamp } from 'firebase/firestore';

export enum SubscriptionPlatform {
  GooglePlay = 'google_play',
  AppStore = 'app_store',
  Web = 'web',
}

export enum SubscriptionStatus {
  Active = 'active',
  Expired = 'expired',
  Cancelled = 'cancelled',
  None = 'none',
  PendingVerification = 'pending_verification',
}

export interface SubscriptionProduct {
  id: string;
  googlePlayId: string;
  appStoreId: string;
  price: string;
  priceUSD: number;
  billingPeriod: string;
  name: string;
  description: string;
}

export interface PurchaseInfo {
  productId: string;
  purchaseToken: string;
  purchaseTime: number;
  orderId: string;
  packageName: string;
  purchaseState: number;
  acknowledged: boolean;
  autoRenewing?: boolean;
}

export interface SubscriptionInfo {
  status: SubscriptionStatus;
  platform: SubscriptionPlatform;
  productId?: string;
  purchaseToken?: string;
  expiryDate?: Timestamp;
  startDate?: Timestamp;
  autoRenewing?: boolean;
  lastVerified?: Timestamp;
  orderId?: string;
}

export interface UserSubscription {
  subscription: SubscriptionInfo;
  email?: string;
  uid: string;
  updatedAt: Timestamp;
}

export interface SubscriptionError {
  code: string;
  message: string;
  userMessage: string;
  recoverable: boolean;
}

export interface SubscriptionManagerDelegate {
  onSubscriptionStatusChanged?: (subscriptionInfo: SubscriptionInfo) => void;
  onPurchaseCompleted?: (purchaseInfo: PurchaseInfo) => void;
  onPurchaseFailed?: (error: SubscriptionError) => void;
  onRestoreCompleted?: (subscriptions: PurchaseInfo[]) => void;
  onRestoreFailed?: (error: SubscriptionError) => void;
}

export interface ProductDetails {
  productId: string;
  productTitle: string;
  productDescription: string;
  price: string;
  priceAmountMicros: number;
  priceCurrencyCode: string;
  subscriptionPeriod: string;
  freeTrialPeriod?: string;
  introductoryPrice?: string;
}

export interface PurchaseResult {
  success: boolean;
  purchaseInfo?: PurchaseInfo;
  error?: SubscriptionError;
}

export const SUBSCRIPTION_PRODUCTS: SubscriptionProduct[] = [
  {
    id: 'easiest_budget_monthly',
    googlePlayId: 'easiest_budget_monthly',
    appStoreId: 'easiest_budget_monthly',
    price: '$5.99',
    priceUSD: 5.99,
    billingPeriod: 'Monthly',
    name: 'Essential Budget Premium',
    description: 'Monthly subscription for premium features',
  },
];

export const SUBSCRIPTION_ERROR_CODES = {
  USER_CANCELED: 'user_canceled',
  PAYMENT_INVALID: 'payment_invalid',
  PAYMENT_NOT_ALLOWED: 'payment_not_allowed',
  ITEM_UNAVAILABLE: 'item_unavailable',
  ITEM_ALREADY_OWNED: 'item_already_owned',
  ITEM_NOT_OWNED: 'item_not_owned',
  DEVELOPER_ERROR: 'developer_error',
  NETWORK_ERROR: 'network_error',
  UNKNOWN_ERROR: 'unknown_error',
  PLATFORM_NOT_SUPPORTED: 'platform_not_supported',
} as const;

export const GOOGLE_PLAY_POLICY_TEXT = `If you cancel a subscription purchased through Google Play's billing system, you will not receive a refund for the current billing period, but will continue to receive your subscription content for the remainder of the current billing period, regardless of the cancellation date. Your cancellation goes into effect after the current billing period has passed.`;
