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

export interface CheckoutOptions {
  /** Theme for checkout UI ('light' | 'dark') */
  theme?: 'light' | 'dark';
}

export interface PurchaseResult {
  found: boolean;
  credits?: number;
  transactionId?: string;
  source?: 'cache' | 'paddle_api';
  status?: string;
  message?: string;
  error?: string;
}

export interface SubscriptionResult {
  success: boolean;
  isPremium?: boolean;
  error?: string;
}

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
   * @param options - Optional checkout configuration
   */
  openCheckout(
    productId: string,
    userEmail: string,
    userId: string,
    onEvent: CheckoutEventCallback,
    options?: CheckoutOptions
  ): void;

  /**
   * Open subscription management portal (if supported)
   */
  openManagementPortal(): Promise<void>;

  /**
   * Wait for purchase completion after checkout closes.
   * Polls local DB first (for webhook), then fetches from payment provider API.
   *
   * @param transactionId - Transaction ID from checkout completion
   * @param options - Polling options
   * @returns Purchase result with credit details
   */
  waitForPurchaseCompletion(
    transactionId: string,
    options?: { maxWaitMs?: number; pollIntervalMs?: number }
  ): Promise<PurchaseResult>;

  /**
   * Wait for subscription activation after checkout closes.
   * Polls subscription status until premium or timeout, then reconciles from Paddle API.
   *
   * @param transactionId - Transaction ID from checkout completion
   * @param options - Polling options
   * @returns Subscription result
   */
  waitForSubscriptionCompletion(
    transactionId: string,
    options?: { maxWaitMs?: number; pollIntervalMs?: number }
  ): Promise<SubscriptionResult>;

  /**
   * Get the provider name for logging
   */
  getProviderName(): string;
}
