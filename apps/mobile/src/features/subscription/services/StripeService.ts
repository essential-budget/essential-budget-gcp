/**
 * Stripe Service
 * Handles Stripe checkout and portal operations
 */

import { auth } from '@/core/config/firebase-config';
import type {
  CheckoutSessionRequest,
  CheckoutSessionResponse,
  PortalSessionResponse
} from '../types';
import { buildApiUrl } from '@/config/api';

export class StripeService {
  /**
   * Create a Stripe checkout session
   */
  async createCheckoutSession(
    priceId: string,
    options?: {
      successUrl?: string;
      cancelUrl?: string;
    }
  ): Promise<CheckoutSessionResponse> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User must be authenticated to create checkout session');
    }

    const token = await user.getIdToken();
    
    const request: CheckoutSessionRequest = {
      priceId,
      ...options,
    };

    const response = await fetch(buildApiUrl('/api/subscription/checkout'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to create checkout session');
    }

    return response.json();
  }

  /**
   * Create a Stripe customer portal session
   */
  async createPortalSession(returnUrl?: string): Promise<PortalSessionResponse> {
    const user = auth.currentUser;
    console.log('[StripeService] Creating portal session for user:', user?.uid);

    if (!user) {
      throw new Error('User must be authenticated to access customer portal');
    }

    const token = await user.getIdToken();
    const url = buildApiUrl('/api/subscription/portal');
    console.log('[StripeService] Portal API URL:', url);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: returnUrl ? JSON.stringify({ returnUrl }) : undefined,
    });

    console.log('[StripeService] Portal response status:', response.status);

    if (!response.ok) {
      const error = await response.json();
      console.error('[StripeService] Portal error response:', error);
      // Include more detailed error message from backend
      const errorMessage = error.message || error.error || 'Failed to create portal session';
      throw new Error(errorMessage);
    }

    const result = await response.json();
    console.log('[StripeService] Portal session response:', result);
    return result;
  }

  /**
   * Redirect to Stripe checkout
   */
  async redirectToCheckout(priceId: string): Promise<void> {
    try {
      const session = await this.createCheckoutSession(priceId);
      if (session.url) {
        window.location.href = session.url;
      } else {
        throw new Error('No checkout URL returned');
      }
    } catch (error) {
      console.error('Failed to redirect to checkout:', error);
      throw error;
    }
  }

  /**
   * Redirect to customer portal
   */
  async redirectToPortal(): Promise<void> {
    try {
      console.log('[StripeService] Starting portal redirect...');
      const session = await this.createPortalSession();
      console.log('[StripeService] Portal session created:', session);

      if (session.url) {
        console.log('[StripeService] Redirecting to portal URL:', session.url);
        window.location.href = session.url;
      } else {
        console.error('[StripeService] No portal URL in response:', session);
        throw new Error('No portal URL returned');
      }
    } catch (error) {
      console.error('[StripeService] Failed to redirect to portal:', error);
      // Make sure we throw the error to be caught by the component
      throw error;
    }
  }

  /**
   * Process checkout success - fallback for webhook failures
   */
  async processCheckoutSuccess(sessionId: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('User must be authenticated to process checkout');
    }

    const token = await user.getIdToken();

    const response = await fetch(buildApiUrl('/api/subscription/checkout-success'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId }),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to process checkout success');
    }

    return response.json();
  }
}

export const stripeService = new StripeService();