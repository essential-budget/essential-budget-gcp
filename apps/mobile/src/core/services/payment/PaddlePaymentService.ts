import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { PaymentService, CheckoutEventCallback, CheckoutOptions, PurchaseResult, SubscriptionResult } from './PaymentService';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const environment = import.meta.env.VITE_PADDLE_ENVIRONMENT as 'sandbox' | 'production';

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
    options?: CheckoutOptions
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
   */
  async waitForPurchaseCompletion(
    transactionId: string,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {}
  ): Promise<PurchaseResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 3000 } = options;
    const startTime = Date.now();

    console.log(`[Payment] Waiting for purchase completion: ${transactionId}`);

    // Poll local DB first (webhook may have already processed it)
    while (Date.now() - startTime < maxWaitMs) {
      try {
        const result = await this.checkPurchaseStatus(transactionId);
        if (result.found) {
          console.log(`[Payment] Purchase found in DB after ${Date.now() - startTime}ms`);
          return result;
        }
      } catch (error) {
        console.warn('[Payment] Error checking purchase status:', error);
        // Continue polling despite errors
      }
      await sleep(pollIntervalMs);
    }

    // Timeout reached - fetch directly from Paddle API via backend
    console.log(`[Payment] Polling timeout reached, reconciling from Paddle API`);
    return this.reconcilePurchase(transactionId);
  }

  /**
   * Check if a purchase has been processed (fast DB lookup)
   */
  private async checkPurchaseStatus(transactionId: string): Promise<PurchaseResult> {
    const response = await fetchWithAuth(`/api/credits/purchase-status/${transactionId}`);

    if (!response.ok) {
      throw new Error(`Failed to check purchase status: ${response.status}`);
    }

    return response.json();
  }

  /**
   * Fetch transaction from Paddle API and process it
   */
  private async reconcilePurchase(transactionId: string): Promise<PurchaseResult> {
    const response = await fetchWithAuth(`/api/credits/reconcile/${transactionId}`, {
      method: 'POST',
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Unknown error' }));
      console.error('[Payment] Reconciliation failed:', error);
      return { found: false, error: error.error || 'Failed to reconcile purchase' };
    }

    return response.json();
  }

  /**
   * Poll for subscription activation after checkout closes.
   * First polls /api/subscription/status, then reconciles from Paddle API if needed.
   */
  async waitForSubscriptionCompletion(
    transactionId: string,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {}
  ): Promise<SubscriptionResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 2000 } = options;
    const startTime = Date.now();

    console.log(`[Payment] Waiting for subscription activation: ${transactionId}`);

    // Poll subscription status (webhook may have already processed it)
    while (Date.now() - startTime < maxWaitMs) {
      try {
        const response = await fetchWithAuth('/api/subscription/status');
        if (response.ok) {
          const data = await response.json();
          if (data.isPremium) {
            console.log(`[Payment] Subscription activated after ${Date.now() - startTime}ms`);
            return { success: true, isPremium: true };
          }
        }
      } catch (error) {
        console.warn('[Payment] Error checking subscription status:', error);
        // Continue polling despite errors
      }
      await sleep(pollIntervalMs);
    }

    // Timeout reached - reconcile from Paddle API
    console.log('[Payment] Polling timeout reached, reconciling from Paddle API');
    try {
      const reconcileResponse = await fetchWithAuth(`/api/credits/reconcile/${transactionId}`, {
        method: 'POST',
      });

      if (reconcileResponse.ok) {
        const result = await reconcileResponse.json();
        if (result.found && result.type === 'subscription') {
          console.log('[Payment] Subscription reconciled from Paddle API');
          // Give a moment for SSE to propagate, then check status
          await sleep(1000);
          const statusResponse = await fetchWithAuth('/api/subscription/status');
          if (statusResponse.ok) {
            const data = await statusResponse.json();
            if (data.isPremium) {
              return { success: true, isPremium: true };
            }
          }
          // Reconciliation succeeded but status not updated yet
          return { success: true, isPremium: true };
        }
      }
    } catch (error) {
      console.error('[Payment] Error reconciling subscription:', error);
    }

    return { success: false, error: 'Subscription activation is taking longer than expected. Please refresh the page.' };
  }

  getProviderName(): string {
    return 'Paddle';
  }
}
