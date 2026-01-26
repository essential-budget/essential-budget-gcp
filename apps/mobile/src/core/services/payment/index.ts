import type { PaymentService } from './PaymentService';
import { PaddlePaymentService } from './PaddlePaymentService';

export type { PaymentService, CheckoutEvent, CheckoutEventCallback, PurchaseResult, SubscriptionResult } from './PaymentService';

/**
 * Get the payment service for the current platform
 *
 * For Android (Cordova): Replace this to return PlayStorePaymentService
 * For iOS (Cordova): Replace this to return AppStorePaymentService
 */
function createPaymentService(): PaymentService {
  // Future: Check platform and return appropriate service
  // if (Capacitor.getPlatform() === 'android') {
  //   return new PlayStorePaymentService();
  // }

  return new PaddlePaymentService();
}

// Singleton instance
export const paymentService = createPaymentService();
