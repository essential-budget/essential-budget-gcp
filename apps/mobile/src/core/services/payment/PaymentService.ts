/**
 * Payment Service Interface
 *
 * Paddle handles all checkout and subscription billing for the web/PWA app.
 * The interface stays general-purpose so a future provider could be added
 * without rippling through the call sites.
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

/**
 * Result from credit purchase confirmation
 */
export interface PurchaseResult {
  /** Whether the purchase was confirmed */
  found: boolean;
  /** Number of credits purchased */
  credits?: number;
  /** Payment provider transaction ID */
  transactionId?: string;
  /** Where the confirmation came from */
  source?: 'poll' | 'reconcile' | 'error';
  /** Transaction status from provider */
  status?: string;
  /** Human-readable message */
  message?: string;
  /** Error message if purchase failed */
  error?: string;
  /** Number of poll attempts made */
  pollAttempts?: number;
  /** Total time spent confirming (ms) */
  confirmationTimeMs?: number;
}

/**
 * Result from subscription activation confirmation
 */
export interface SubscriptionResult {
  /** Whether the subscription was activated */
  success: boolean;
  /** Whether user now has premium status */
  isPremium?: boolean;
  /** Payment provider subscription ID */
  subscriptionId?: string;
  /** When the current billing period ends */
  currentPeriodEnd?: Date;
  /** Where the confirmation came from */
  source?: 'poll' | 'reconcile' | 'error';
  /** Error message if activation failed */
  error?: string;
  /** Number of poll attempts made */
  pollAttempts?: number;
  /** Total time spent confirming (ms) */
  confirmationTimeMs?: number;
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
    options?: CheckoutOptions,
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
    options?: { maxWaitMs?: number; pollIntervalMs?: number },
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
    options?: { maxWaitMs?: number; pollIntervalMs?: number },
  ): Promise<SubscriptionResult>;

  /**
   * Close the checkout overlay (if open)
   * Call after confirming purchase via SSE/polling
   */
  closeCheckout(): void;

  /**
   * Get the provider name for logging
   */
  getProviderName(): string;
}
