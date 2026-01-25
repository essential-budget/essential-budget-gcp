/**
 * Payment Service Interface
 *
 * Abstraction layer for payment providers:
 * - Paddle (web/PWA)
 * - Play Store (Android via Cordova) - future
 * - App Store (iOS via Cordova) - future
 */

export type CheckoutEvent = {
  type: 'completed' | 'closed' | 'error';
  transactionId?: string;
  error?: string;
};

export type CheckoutEventCallback = (event: CheckoutEvent) => void;

export interface PaymentService {
  /**
   * Initialize the payment provider
   * Call once on app startup
   */
  initialize(): Promise<void>;

  /**
   * Check if initialized
   */
  isInitialized(): boolean;

  /**
   * Open checkout for a product
   * @param productId - Provider-specific product/price ID
   * @param userEmail - User's email
   * @param userId - User ID to associate with purchase (Firebase UID)
   * @param onEvent - Callback for checkout events
   */
  openCheckout(
    productId: string,
    userEmail: string,
    userId: string,
    onEvent: CheckoutEventCallback
  ): void;

  /**
   * Open subscription management portal (if supported)
   */
  openManagementPortal(): Promise<void>;

  /**
   * Get the provider name for logging
   */
  getProviderName(): string;
}
