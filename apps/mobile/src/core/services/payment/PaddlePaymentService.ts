import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { pollUntilComplete } from './pollUntilComplete';
import type {
  PaymentService,
  CheckoutEventCallback,
  CheckoutOptions,
  PurchaseResult,
  SubscriptionResult,
} from './PaymentService';

// Payment timing constants
const SSE_PROPAGATION_DELAY_MS = 1000; // Delay after reconciliation to let SSE propagate

/**
 * Paddle payment service implementation
 * Used for web/PWA deployments
 */
export class PaddlePaymentService implements PaymentService {
  private paddle: Paddle | undefined;
  private initialized = false;
  private currentEventCallback: CheckoutEventCallback | null = null;

  async initialize(): Promise<void> {
    if (this.initialized) return;

    const clientToken = import.meta.env.VITE_PADDLE_CLIENT_TOKEN;
    const environment = import.meta.env.VITE_PADDLE_ENVIRONMENT as
      | 'sandbox'
      | 'production';

    if (!clientToken) {
      throw new Error('VITE_PADDLE_CLIENT_TOKEN is not configured');
    }

    this.paddle = await initializePaddle({
      environment,
      token: clientToken,
      eventCallback: (event) => {
        if (!this.currentEventCallback) return;

        // Map Paddle events to our abstraction
        if (event.name === 'checkout.completed') {
          // Don't close overlay yet - let caller close after confirming via SSE/polling
          this.currentEventCallback({
            type: 'completed',
            transactionId: event.data?.transaction_id,
          });
          this.currentEventCallback = null;
        } else if (event.name === 'checkout.closed') {
          this.currentEventCallback({ type: 'closed' });
          this.currentEventCallback = null;
        } else if (event.name === 'checkout.error') {
          this.currentEventCallback({
            type: 'error',
            error: 'Checkout failed',
          });
          this.currentEventCallback = null;
        }
      },
    });

    this.initialized = true;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  openCheckout(
    productId: string,
    userEmail: string,
    userId: string,
    onEvent: CheckoutEventCallback,
    options?: CheckoutOptions,
  ): void {
    if (!this.paddle) {
      throw new Error('Paddle not initialized');
    }

    this.currentEventCallback = onEvent;

    this.paddle.Checkout.open({
      items: [{ priceId: productId, quantity: 1 }],
      customer: { email: userEmail },
      customData: { firebase_uid: userId },
      settings: {
        displayMode: 'overlay',
        theme: options?.theme ?? 'light',
        locale: 'en',
        allowLogout: false,
      },
    });
  }

  async openManagementPortal(): Promise<void> {
    const response = await fetchWithAuth('/api/subscription/portal', {
      method: 'POST',
    });

    if (!response.ok) {
      throw new Error('Failed to create portal session');
    }

    const { url } = await response.json();
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /**
   * Poll for purchase completion after checkout closes.
   * First checks local DB (fast, if webhook already processed),
   * then fetches from Paddle API if webhook hasn't arrived.
   *
   * Uses the generic pollUntilComplete utility for robust polling with:
   * - Exponential backoff on consecutive errors
   * - Configurable timeouts and intervals
   * - Comprehensive logging
   */
  async waitForPurchaseCompletion(
    transactionId: string,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {},
  ): Promise<PurchaseResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 3000 } = options;

    const pollResult = await pollUntilComplete<PurchaseResult>({
      label: `purchase ${transactionId}`,
      maxWaitMs,
      pollIntervalMs,
      maxPollIntervalMs: 5000,

      checkFn: async () => {
        const result = await this.checkPurchaseStatus(transactionId);
        return {
          done: result.found,
          result,
          error: result.error,
        };
      },

      reconcileFn: async () => {
        const result = await this.reconcilePurchase(transactionId);
        return {
          done: result.found,
          result,
          error: result.error,
        };
      },
    });

    if (pollResult.success && pollResult.data) {
      return {
        ...pollResult.data,
        source: pollResult.source,
        pollAttempts: pollResult.attempts,
        confirmationTimeMs: pollResult.elapsedMs,
      };
    }

    // Return failure result with diagnostic info
    return {
      found: false,
      error: pollResult.error || 'Purchase confirmation timed out',
      source: pollResult.source,
      pollAttempts: pollResult.attempts,
      confirmationTimeMs: pollResult.elapsedMs,
    };
  }

  /**
   * Check if a purchase has been processed (fast DB lookup)
   */
  private async checkPurchaseStatus(
    transactionId: string,
  ): Promise<PurchaseResult> {
    const response = await fetchWithAuth(
      `/api/credits/purchase-status/${transactionId}`,
    );

    if (!response.ok) {
      throw new Error(`Failed to check purchase status: ${response.status}`);
    }

    return response.json();
  }

  /**
   * Fetch transaction from Paddle API and process it
   */
  private async reconcilePurchase(
    transactionId: string,
  ): Promise<PurchaseResult> {
    const response = await fetchWithAuth(
      `/api/credits/reconcile/${transactionId}`,
      {
        method: 'POST',
      },
    );

    if (!response.ok) {
      const error = await response
        .json()
        .catch(() => ({ error: 'Unknown error' }));
      console.error('[Payment] Reconciliation failed:', error);
      return {
        found: false,
        error: error.error || 'Failed to reconcile purchase',
      };
    }

    return response.json();
  }

  /**
   * Poll for subscription activation after checkout closes.
   * First polls /api/subscription/status, then reconciles from Paddle API if needed.
   *
   * Uses the generic pollUntilComplete utility for robust polling with:
   * - Exponential backoff on consecutive errors
   * - Configurable timeouts and intervals
   * - Comprehensive logging
   */
  async waitForSubscriptionCompletion(
    transactionId: string,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {},
  ): Promise<SubscriptionResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 2000 } = options;

    const pollResult = await pollUntilComplete<SubscriptionResult>({
      label: `subscription ${transactionId}`,
      maxWaitMs,
      pollIntervalMs,
      maxPollIntervalMs: 4000,

      checkFn: async () => {
        const response = await fetchWithAuth('/api/subscription/status');

        if (!response.ok) {
          return {
            done: false,
            error: `Status check failed: ${response.status}`,
          };
        }

        const data = await response.json();

        if (data.isPremium) {
          return {
            done: true,
            result: {
              success: true,
              isPremium: true,
              subscriptionId: data.subscriptionId,
              currentPeriodEnd: data.subscriptionPeriodEnd
                ? new Date(data.subscriptionPeriodEnd)
                : undefined,
            },
          };
        }

        return { done: false };
      },

      reconcileFn: async () => {
        // First, try to reconcile the transaction from Paddle API
        const reconcileResponse = await fetchWithAuth(
          `/api/credits/reconcile/${transactionId}`,
          { method: 'POST' },
        );

        if (!reconcileResponse.ok) {
          return {
            done: false,
            error: `Reconciliation failed: ${reconcileResponse.status}`,
          };
        }

        const reconcileResult = await reconcileResponse.json();

        if (!reconcileResult.found || reconcileResult.type !== 'subscription') {
          return {
            done: false,
            error: reconcileResult.error || 'Transaction is not a subscription',
          };
        }

        // Reconciliation succeeded - give SSE a moment to propagate, then verify status
        await new Promise((resolve) =>
          setTimeout(resolve, SSE_PROPAGATION_DELAY_MS),
        );

        const statusResponse = await fetchWithAuth('/api/subscription/status');

        if (statusResponse.ok) {
          const data = await statusResponse.json();
          return {
            done: true,
            result: {
              success: true,
              isPremium: data.isPremium ?? true, // Assume premium if reconcile succeeded
              subscriptionId: data.subscriptionId,
              currentPeriodEnd: data.subscriptionPeriodEnd
                ? new Date(data.subscriptionPeriodEnd)
                : undefined,
            },
          };
        }

        // Status check failed but reconciliation succeeded - assume success
        return {
          done: true,
          result: {
            success: true,
            isPremium: true,
          },
        };
      },
    });

    if (pollResult.success && pollResult.data) {
      return {
        ...pollResult.data,
        source: pollResult.source,
        pollAttempts: pollResult.attempts,
        confirmationTimeMs: pollResult.elapsedMs,
      };
    }

    // Return failure result with diagnostic info
    return {
      success: false,
      error:
        pollResult.error ||
        'Subscription activation is taking longer than expected. Please refresh the page.',
      source: pollResult.source,
      pollAttempts: pollResult.attempts,
      confirmationTimeMs: pollResult.elapsedMs,
    };
  }

  closeCheckout(): void {
    this.paddle?.Checkout.close();
  }

  getProviderName(): string {
    return 'Paddle';
  }
}
