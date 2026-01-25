import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { PaymentService, CheckoutEventCallback } from './PaymentService';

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
    onEvent: CheckoutEventCallback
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
        theme: 'light',
        locale: 'en',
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

  getProviderName(): string {
    return 'Paddle';
  }
}
