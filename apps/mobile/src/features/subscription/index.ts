/**
 * Subscription Feature Module
 */

// Services
export { stripeService } from './services/StripeService';
export { subscriptionService } from './services/SubscriptionService';

// Components
export { SubscriptionStatus } from './components/SubscriptionStatus';
export { PremiumFeaturesList } from './components/PremiumFeaturesList';
export { UpgradePrompt } from './components/UpgradePrompt';

// Pages
// export { SubscriptionPage } from './pages/SubscriptionPage'; // Removed - page deleted

// Types
export type {
  SubscriptionStatus as SubscriptionStatusType,
  SubscriptionTier,
  SubscriptionData,
  CheckoutSessionRequest,
  CheckoutSessionResponse,
  PortalSessionResponse,
  PremiumFeature,
  BillingDetails,
} from './types';