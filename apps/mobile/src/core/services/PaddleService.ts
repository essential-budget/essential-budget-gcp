/**
 * Paddle Service
 * Handles Paddle.js initialization and checkout overlay
 *
 * Usage:
 * 1. Initialize Paddle on app load: await paddleService.initialize()
 * 2. Open checkout: await paddleService.openCheckout(priceId, userEmail, firebaseUid)
 * 3. Redirect to portal: await paddleService.redirectToPortal()
 */

import { initializePaddle, type Paddle } from '@paddle/paddle-js';
import { auth } from '@/core/config/firebase-config';

class PaddleService {
  private paddle: Paddle | undefined;
  private initialized = false;

  /**
   * Initialize Paddle.js
   * Call this once on app load (e.g., in App.tsx or main component)
   */
  async initialize(): Promise<void> {
    if (this.initialized) {
      console.log('[Paddle] Already initialized');
      return;
    }

    const clientToken = import.meta.env.VITE_PADDLE_CLIENT_TOKEN;
    const environment = import.meta.env.VITE_PADDLE_ENVIRONMENT as 'sandbox' | 'production';

    if (!clientToken) {
      throw new Error('VITE_PADDLE_CLIENT_TOKEN is not configured');
    }

    if (!environment || !['sandbox', 'production'].includes(environment)) {
      throw new Error('VITE_PADDLE_ENVIRONMENT must be "sandbox" or "production"');
    }

    console.log(`[Paddle] Initializing in ${environment} mode`);

    this.paddle = await initializePaddle({
      environment,
      token: clientToken,
    });

    this.initialized = true;
    console.log('[Paddle] Initialized successfully');
  }

  /**
   * Open Paddle checkout overlay
   *
   * @param priceId - Paddle price ID (format: pri_...)
   * @param userEmail - User's email to pre-fill
   * @param firebaseUid - Firebase UID to pass in custom_data (used by webhook)
   */
  async openCheckout(priceId: string, userEmail: string, firebaseUid: string): Promise<void> {
    if (!this.paddle) {
      throw new Error('[Paddle] Not initialized. Call initialize() first.');
    }

    const environment = import.meta.env.VITE_PADDLE_ENVIRONMENT;
    console.log('[Paddle] Opening checkout with config:', {
      environment,
      priceId,
      userEmail,
      firebaseUid
    });

    try {
      this.paddle.Checkout.open({
        items: [{ priceId, quantity: 1 }],
        customer: {
          email: userEmail,
        },
        customData: {
          firebase_uid: firebaseUid,
        },
      });
    } catch (error) {
      console.error('[Paddle] Checkout error:', error);
      throw error;
    }
  }

  /**
   * Redirect to customer portal
   * Makes API call to backend to get authenticated portal URL
   */
  async redirectToPortal(): Promise<void> {
    try {
      const user = auth.currentUser;
      if (!user) {
        throw new Error('User not authenticated');
      }

      const token = await user.getIdToken();

      // Get backend URL from environment
      const backendUrl = import.meta.env.VITE_BACKEND_URL;
      if (!backendUrl) {
        throw new Error('Backend URL not configured');
      }

      // Get portal URL from backend
      const response = await fetch(`${backendUrl}/api/subscription/portal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[Paddle] Portal API error:', errorText);
        throw new Error('Failed to create portal session');
      }

      const { url } = await response.json();

      // Open portal in a new tab so users can close it and return to the app
      const portalWindow = window.open(url, '_blank', 'noopener,noreferrer');

      if (!portalWindow) {
        throw new Error('Failed to open portal window. Please allow popups for this site.');
      }
    } catch (error) {
      console.error('[Paddle] Error redirecting to portal:', error);
      throw error;
    }
  }

  /**
   * Check if Paddle is initialized
   */
  isInitialized(): boolean {
    return this.initialized;
  }
}

// Export singleton instance
export const paddleService = new PaddleService();
