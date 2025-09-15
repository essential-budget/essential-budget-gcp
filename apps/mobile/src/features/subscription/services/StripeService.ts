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

const API_BASE_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3000';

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

    const response = await fetch(`${API_BASE_URL}/api/subscription/checkout`, {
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
    if (!user) {
      throw new Error('User must be authenticated to access customer portal');
    }

    const token = await user.getIdToken();

    const response = await fetch(`${API_BASE_URL}/api/subscription/portal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: returnUrl ? JSON.stringify({ returnUrl }) : undefined,
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || 'Failed to create portal session');
    }

    return response.json();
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
      const session = await this.createPortalSession();
      if (session.url) {
        window.location.href = session.url;
      } else {
        throw new Error('No portal URL returned');
      }
    } catch (error) {
      console.error('Failed to redirect to portal:', error);
      throw error;
    }
  }
}

export const stripeService = new StripeService();