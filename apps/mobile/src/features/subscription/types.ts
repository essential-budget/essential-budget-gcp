/**
 * Subscription Feature Types
 */

export type SubscriptionStatus = 
  | 'active' 
  | 'canceled' 
  | 'incomplete' 
  | 'incomplete_expired' 
  | 'past_due' 
  | 'trialing' 
  | 'unpaid';

export type SubscriptionTier = 'free' | 'premium';

export interface SubscriptionData {
  status: SubscriptionStatus;
  source: 'stripe' | 'apple' | 'google' | 'none';
  productId?: string;
  expiresAt?: Date;
  updatedAt: Date;
  tier: SubscriptionTier;
}

export interface StripeCustomer {
  customerId: string;
  email?: string;
  created: Date;
}

export interface CheckoutSessionRequest {
  priceId: string;
  customerId?: string;
  successUrl?: string;
  cancelUrl?: string;
}

export interface CheckoutSessionResponse {
  url: string;
  sessionId: string;
}

export interface PortalSessionResponse {
  url: string;
}

export interface PremiumFeature {
  id: string;
  name: string;
  description: string;
  icon: string;
  available: boolean;
}

export interface BillingDetails {
  nextBillingDate?: Date;
  amount?: number;
  currency?: string;
  paymentMethod?: {
    type: string;
    last4?: string;
  };
}

export interface SubscriptionError {
  code: string;
  message: string;
  details?: any;
}