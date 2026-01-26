/**
 * Paddle Client Service
 * Implements lazy initialization pattern for Paddle SDK
 */

import { Paddle, Environment } from '@paddle/paddle-node-sdk';
import { createHmac, timingSafeEqual } from 'crypto';

let _paddle: Paddle | null = null;

/**
 * Get Paddle client instance with lazy initialization
 * Supports both sandbox and production environments
 */
export const getPaddleClient = (): Paddle => {
  if (!_paddle) {
    const apiKey = process.env.PADDLE_API_KEY;
    const environment = process.env.PADDLE_ENVIRONMENT;

    if (!apiKey) {
      throw new Error(
        'PADDLE_API_KEY is not configured in environment variables'
      );
    }

    if (!environment || !['sandbox', 'production'].includes(environment)) {
      throw new Error(
        'PADDLE_ENVIRONMENT must be set to "sandbox" or "production"'
      );
    }

    // Use Environment enum for type safety
    _paddle = new Paddle(apiKey, {
      environment: environment === 'production' ? Environment.production : Environment.sandbox,
    });
  }

  return _paddle;
};

/**
 * Verify Paddle webhook signature using HMAC SHA256
 *
 * Paddle-Signature format: "ts=1704110400;h1=abc123..."
 * Signed payload: timestamp + ":" + raw body
 *
 * @param rawBody - Raw webhook body (must not be parsed)
 * @param signature - Paddle-Signature header value
 * @param webhookSecret - Webhook secret from Paddle Dashboard
 * @returns true if signature is valid
 * @throws Error if signature format is invalid
 */
export const verifyPaddleWebhook = (
  rawBody: string,
  signature: string,
  webhookSecret: string
): boolean => {
  // Parse Paddle-Signature header
  const parts = signature.split(';');
  const timestampPart = parts.find((p) => p.startsWith('ts='));
  const signaturePart = parts.find((p) => p.startsWith('h1='));

  if (!timestampPart || !signaturePart) {
    throw new Error(
      'Invalid Paddle-Signature format: missing ts or h1 component'
    );
  }

  const timestamp = timestampPart.split('=')[1];
  const h1Signature = signaturePart.split('=')[1];

  if (!timestamp || !h1Signature) {
    throw new Error('Invalid Paddle-Signature format: empty ts or h1 value');
  }

  // Build signed payload: timestamp + ":" + raw body
  const signedPayload = `${timestamp}:${rawBody}`;

  // Compute HMAC SHA256
  const expectedSignature = createHmac('sha256', webhookSecret)
    .update(signedPayload)
    .digest('hex');

  // Timing-safe comparison to prevent timing attacks
  if (expectedSignature.length !== h1Signature.length) {
    return false;
  }

  // Convert to Uint8Array for compatibility with timingSafeEqual
  const expectedBytes = new Uint8Array(Buffer.from(expectedSignature, 'utf8'));
  const actualBytes = new Uint8Array(Buffer.from(h1Signature, 'utf8'));

  return timingSafeEqual(expectedBytes, actualBytes);
};

/**
 * Fetch subscription status directly from Paddle API
 * Used for reconciliation when webhooks may have been missed
 *
 * @param subscriptionId - Paddle subscription ID (sub_...)
 * @returns Subscription data from Paddle or null if not found
 */
export const getSubscriptionFromPaddle = async (
  subscriptionId: string
): Promise<{
  id: string;
  status: string;
  customerId: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  scheduledChange: { action: string; effectiveAt: string } | null;
  canceledAt: string | null;
} | null> => {
  try {
    const paddle = getPaddleClient();
    const subscription = await paddle.subscriptions.get(subscriptionId);

    if (!subscription) {
      return null;
    }

    return {
      id: subscription.id,
      status: subscription.status,
      customerId: subscription.customerId,
      currentPeriodStart: subscription.currentBillingPeriod?.startsAt
        ? new Date(subscription.currentBillingPeriod.startsAt)
        : null,
      currentPeriodEnd: subscription.currentBillingPeriod?.endsAt
        ? new Date(subscription.currentBillingPeriod.endsAt)
        : null,
      scheduledChange: subscription.scheduledChange
        ? {
            action: subscription.scheduledChange.action,
            effectiveAt: subscription.scheduledChange.effectiveAt,
          }
        : null,
      canceledAt: subscription.canceledAt || null,
    };
  } catch (error) {
    console.error('[Paddle] Error fetching subscription:', subscriptionId, error);
    return null;
  }
};
