/**
 * Paddle Client Service
 * Implements lazy initialization pattern for Paddle SDK
 */

import { Paddle, Environment } from '@paddle/paddle-node-sdk';
import type { ListTransactionQueryParameters } from '@paddle/paddle-node-sdk';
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
        'PADDLE_API_KEY is not configured in environment variables',
      );
    }

    if (!environment || !['sandbox', 'production'].includes(environment)) {
      throw new Error(
        'PADDLE_ENVIRONMENT must be set to "sandbox" or "production"',
      );
    }

    // Use Environment enum for type safety
    _paddle = new Paddle(apiKey, {
      environment:
        environment === 'production'
          ? Environment.production
          : Environment.sandbox,
    });
  }

  return _paddle;
};

/**
 * Page size for the reconciliation sweep's List Transactions call.
 * Paddle's documented maximum per page is 200.
 */
export const PADDLE_TRANSACTION_PAGE_SIZE = 200;

/**
 * Build the List Transactions query the hourly reconciliation sweep uses to
 * find every transaction Paddle updated since the last watermark.
 *
 * THE ONE RULE THIS FUNCTION EXISTS TO ENFORCE (defect D-060): a Paddle
 * comparison operator belongs in the query-parameter KEY, never in the value.
 * Paddle's List Transactions reference documents the filter as
 * `updated_at[GTE]=2023-04-18T17:03:26`; the SDK mirrors that by declaring
 * `'updatedAt[GTE]'` as its own key on `ListTransactionQueryParameters` and
 * snake-casing the key at serialization time.
 * (https://developer.paddle.com/api-reference/transactions/list-transactions)
 *
 * The job originally sent the operator inside the value
 * (``updatedAt: `[GTE]${iso}` ``), which serializes to
 * `updated_at=%5BGTE%5D<iso>`; Paddle answers "Invalid timestamp as a query
 * parameter", so the safety net for missed purchase webhooks failed on every
 * hourly run from the day it shipped until this fix. The return type is bound
 * to the SDK's own parameter type, so a future typo in the operator key is a
 * compile error rather than a silent hourly outage.
 */
export function buildTransactionsUpdatedSinceQuery(
  since: Date,
  perPage: number = PADDLE_TRANSACTION_PAGE_SIZE,
): ListTransactionQueryParameters {
  return {
    'updatedAt[GTE]': since.toISOString(),
    status: ['completed'],
    perPage,
  };
}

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
  webhookSecret: string,
): boolean => {
  // Parse Paddle-Signature header
  const parts = signature.split(';');
  const timestampPart = parts.find((p) => p.startsWith('ts='));
  const signaturePart = parts.find((p) => p.startsWith('h1='));

  if (!timestampPart || !signaturePart) {
    throw new Error(
      'Invalid Paddle-Signature format: missing ts or h1 component',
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
  subscriptionId: string,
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
    console.error(
      '[Paddle] Error fetching subscription:',
      subscriptionId,
      error,
    );
    return null;
  }
};

/**
 * Result of a `cancelPaddleSubscription` call.
 *
 * `ok: true` means external billing has stopped (or was already stopped).
 * `ok: false` means we could not confirm cancellation and the caller MUST
 * NOT proceed with destructive local actions (e.g. account deletion) that
 * would orphan the still-billing Paddle subscription.
 */
export type CancelPaddleSubscriptionResult =
  | { ok: true; alreadyCanceled?: boolean }
  | { ok: false; error: string; errorCode?: string };

/**
 * Cancel a Paddle subscription immediately.
 *
 * Used when a user deletes their account: external billing must stop the
 * moment the account record goes away. If Paddle is unreachable or
 * rejects the cancel, the caller should treat this as a hard failure and
 * surface it back to the user, NOT proceed with local deletion. Deleting
 * the local row while billing is still active would leave the user
 * getting charged with no automated way to reconnect Paddle webhooks to
 * a now-missing user record.
 *
 * The "already canceled" case (Paddle's
 * `subscription_is_canceled_action_invalid`) is treated as success: the
 * external state is exactly where we want it, regardless of whether the
 * cancel was performed by this call or a prior one.
 *
 * @param subscriptionId - Paddle subscription ID (sub_...)
 */
export const cancelPaddleSubscription = async (
  subscriptionId: string,
): Promise<CancelPaddleSubscriptionResult> => {
  try {
    const paddle = getPaddleClient();
    await paddle.subscriptions.cancel(subscriptionId, {
      effectiveFrom: 'immediately',
    });
    return { ok: true };
  } catch (error) {
    // Paddle's ApiError carries a `code` field. Duck-type rather than
    // `instanceof` so the helper stays unit-testable without constructing
    // the SDK error class.
    const errorCode =
      error &&
      typeof error === 'object' &&
      'code' in error &&
      typeof (error as { code: unknown }).code === 'string'
        ? (error as { code: string }).code
        : undefined;

    if (errorCode === 'subscription_is_canceled_action_invalid') {
      return { ok: true, alreadyCanceled: true };
    }

    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    // subscription_id only -- avoid logging the full Paddle response which
    // may contain customer-identifying fields.
    console.error('[Paddle] Cancel failed for subscription', subscriptionId, {
      code: errorCode,
      message: errorMessage,
    });
    return { ok: false, error: errorMessage, errorCode };
  }
};
