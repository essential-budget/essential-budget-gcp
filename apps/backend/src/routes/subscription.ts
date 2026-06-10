import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
  getPaddleClient,
  verifyPaddleWebhook,
} from '../lib/services/paddle-client';
import { requireAuth } from '../middleware/auth';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { createUserRepository } from '../repositories/user.repository';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { handlePremiumExpiration } from '../lib/services/premium-expiration.service';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createCreditsService } from '../services/credits.service';
import { processTransactionCompleted } from '../services/transaction-processor';
import { sql, transaction } from '../db/config';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { PlaidService } from '../services/PlaidService';
import { getPlaidRateLimiter } from '../services/PlaidRateLimiter';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { CustomerPortalSession } from '@paddle/paddle-node-sdk';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
  pgUserId: string;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * Extract Firebase UID from webhook event data
 * Follows CLAUDE.md Rule #2: ONE function to avoid duplication
 */
function getFirebaseUidFromEvent(eventData: {
  custom_data?: { firebase_uid?: string };
}): string | null {
  return eventData.custom_data?.firebase_uid || null;
}

/**
 * Get PostgreSQL user from Firebase UID
 * Returns null if not found (allows webhook to continue gracefully)
 * Follows CLAUDE.md Rule #2: Avoid duplicating user lookup logic
 */
async function getUserFromFirebaseUid(firebaseUid: string) {
  const userRepo = createUserRepository();
  const user = await userRepo.findByFirebaseUid(firebaseUid);

  if (!user) {
    console.error('[Webhook] User not found in PostgreSQL:', firebaseUid);
  }

  return user;
}

// Webhook endpoint (no auth, verified by Paddle signature)
app.post('/webhook', async (c) => {
  const requestId = crypto.randomUUID().substring(0, 8);
  console.log(`[${requestId}] ====== PADDLE WEBHOOK RECEIVED ======`);

  const body = await c.req.text();
  const signature = c.req.header('Paddle-Signature');

  console.log(`[${requestId}] Webhook headers:`, {
    hasSignature: !!signature,
    signaturePrefix: signature?.substring(0, 20),
    contentLength: body.length,
    timestamp: new Date().toISOString(),
  });

  if (!signature) {
    console.error(`[${requestId}] ❌ Missing Paddle-Signature header`);
    throw new HTTPException(400, { message: 'No Paddle-Signature provided' });
  }

  // Verify webhook signature
  try {
    const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error(
        `[${requestId}] ❌ PADDLE_WEBHOOK_SECRET not configured in environment`,
      );
      throw new HTTPException(500, { message: 'Webhook not configured' });
    }

    const isValid = verifyPaddleWebhook(body, signature, webhookSecret);
    if (!isValid) {
      console.error(
        `[${requestId}] ❌ Paddle webhook signature verification failed`,
      );
      console.error(`[${requestId}] Body preview:`, body.substring(0, 200));
      throw new HTTPException(400, { message: 'Invalid webhook signature' });
    }

    console.log(`[${requestId}] ✅ Paddle webhook signature verified`);
  } catch (err) {
    const error = err as Error;
    console.error(
      `[${requestId}] ❌ Webhook verification error:`,
      error.message,
    );
    throw new HTTPException(400, {
      message: `Webhook Error: ${error.message}`,
    });
  }

  // Parse the webhook event
  const event = JSON.parse(body);
  console.log(`[${requestId}] 📦 Processing Paddle event:`, {
    eventType: event.event_type,
    eventId: event.event_id,
    occurredAt: event.occurred_at,
  });

  try {
    switch (event.event_type) {
      case 'transaction.completed': {
        const transaction = event.data;
        console.log(`[${requestId}] 💰 Transaction completed:`, {
          transactionId: transaction.id,
          customerId: transaction.customer_id,
          subscriptionId:
            transaction.subscription_id || 'NONE (one-time purchase)',
          amount: transaction.details?.totals?.total,
          currency: transaction.currency_code,
        });

        const firebaseUid = getFirebaseUidFromEvent(transaction);
        if (!firebaseUid) {
          console.error(
            `[${requestId}] ❌ No firebase_uid in transaction custom_data`,
          );
          console.error(
            `[${requestId}] Transaction custom_data:`,
            JSON.stringify(transaction.custom_data),
          );
          break;
        }

        console.log(
          `[${requestId}] 🔍 Looking up user with Firebase UID:`,
          firebaseUid,
        );
        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) {
          console.error(
            `[${requestId}] ❌ User not found in PostgreSQL for Firebase UID:`,
            firebaseUid,
          );
          break;
        }

        console.log(`[${requestId}] ✅ Found user in PostgreSQL:`, {
          userId: user.id,
          email: user.eml,
        });

        // Process transaction using shared idempotent handler
        try {
          const result = await processTransactionCompleted({
            transaction,
            pgUserId: user.id,
            firebaseUid,
            userEmail: user.eml ?? '',
            requestId,
            ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
            userAgent: c.req.header('user-agent'),
          });

          if (result.type === 'credits') {
            console.log(
              `[${requestId}] ✅ Credit pack purchased: ${result.credits} credits for user ${user.id}`,
            );
          } else if (result.type === 'subscription') {
            console.log(
              `[${requestId}] ✅ Subscription payment processed for user ${user.id}`,
            );
          } else {
            console.log(
              `[${requestId}] ⚠️ Transaction skipped: ${result.reason}`,
            );
          }
        } catch (error) {
          console.error(
            `[${requestId}] ❌ Failed to process transaction:`,
            error,
          );
          // Don't throw - acknowledge webhook, Paddle may retry if needed
        }

        break;
      }

      case 'subscription.created': {
        const subscription = event.data;
        console.log(`[${requestId}] 📋 Subscription created:`, {
          subscriptionId: subscription.id,
          customerId: subscription.customer_id,
          status: subscription.status,
          billingCycle: subscription.billing_cycle?.interval,
        });

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error(
            `[${requestId}] ❌ No firebase_uid in subscription custom_data`,
          );
          console.error(
            `[${requestId}] Subscription custom_data:`,
            JSON.stringify(subscription.custom_data),
          );
          break;
        }

        console.log(
          `[${requestId}] 🔍 Looking up user with Firebase UID:`,
          firebaseUid,
        );
        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) {
          console.error(
            `[${requestId}] ❌ User not found in PostgreSQL for Firebase UID:`,
            firebaseUid,
          );
          break;
        }

        console.log(`[${requestId}] ✅ Found user in PostgreSQL:`, {
          userId: user.id,
          email: user.eml,
        });

        // Store full subscription details
        const subscriptionRepo = createSubscriptionRepository({
          correlationId: requestId,
        });
        await subscriptionRepo.upsert({
          user_id: user.id,
          subscriptionId: subscription.id,
          customerId: subscription.customer_id,
          status: subscription.status,
          tier: 'premium',
          source: 'paddle',
          currentPeriodStart: subscription.current_billing_period?.starts_at
            ? new Date(subscription.current_billing_period.starts_at)
            : undefined,
          currentPeriodEnd: subscription.current_billing_period?.ends_at
            ? new Date(subscription.current_billing_period.ends_at)
            : undefined,
        });
        console.log(`[${requestId}] ✅ Updated subscription details:`, {
          firebaseUid,
          userId: user.id,
          subscriptionId: subscription.id,
          status: subscription.status,
          periodStart: subscription.current_billing_period?.starts_at,
          periodEnd: subscription.current_billing_period?.ends_at,
        });

        // Grant premium signup bonus (100 free credits, first-time only)
        // NOTE: grantPremiumSignupBonus handles atomicity internally -
        // it uses an atomic UPDATE to check and set received_signup_credits flag
        const creditsServiceForBonus = createCreditsService();

        try {
          const bonusGranted =
            await creditsServiceForBonus.grantPremiumSignupBonus(
              user.id,
              firebaseUid,
              user.eml ?? '',
            );

          if (bonusGranted) {
            console.log(
              `[${requestId}] ✅ Premium signup bonus (100 credits) granted to user ${user.id}`,
            );
          } else {
            console.log(
              `[${requestId}] ℹ️ User already received signup bonus, skipping`,
            );
          }
        } catch (error) {
          console.error(
            `[${requestId}] ❌ Failed to grant signup bonus:`,
            error,
          );
          // Don't throw - subscription was created, bonus is secondary
        }

        // Apply Premium activation defaults: hide the Picks tab by default.
        //
        // Migration 053 already sets `user_settings.hide_offers` column default
        // to true, so any user_settings row inserted post-053 starts hidden.
        // The only situation where this hook needs to act is the rare case
        // where user_settings does NOT yet exist when subscription.created
        // arrives -- in that case insert a row so the column default kicks in.
        //
        // Crucially, this must NOT touch existing rows. `subscription.created`
        // also fires on resubscribe-after-cancel, and the previous
        // unconditional UPDATE silently reverted a returning user's choice
        // to show Picks. ON CONFLICT DO NOTHING preserves their preference.
        try {
          await sql`
            INSERT INTO user_settings (user_id)
            VALUES (${user.id}::uuid)
            ON CONFLICT (user_id) DO NOTHING
          `;
          console.log(
            `[${requestId}] ✅ Premium activation defaults applied (existing user_settings rows preserved) for ${user.id}`,
          );
        } catch (error) {
          console.error(
            `[${requestId}] ❌ Failed to apply Premium activation defaults:`,
            error,
          );
          // Don't throw - subscription was created, this is a non-critical default.
        }

        break;
      }

      case 'subscription.updated': {
        const subscription = event.data;
        console.log(`[${requestId}] 🔄 Subscription updated:`, {
          subscriptionId: subscription.id,
          status: subscription.status,
          scheduledChange: subscription.scheduled_change?.action || 'none',
          previousStatus: event.data.previous_status,
        });

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error(
            `[${requestId}] ❌ No firebase_uid in subscription custom_data`,
          );
          console.error(
            `[${requestId}] Subscription custom_data:`,
            JSON.stringify(subscription.custom_data),
          );
          break;
        }

        console.log(
          `[${requestId}] 🔍 Looking up user with Firebase UID:`,
          firebaseUid,
        );
        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) {
          console.error(
            `[${requestId}] ❌ User not found in PostgreSQL for Firebase UID:`,
            firebaseUid,
          );
          break;
        }

        console.log(`[${requestId}] ✅ Found user in PostgreSQL:`, {
          userId: user.id,
          email: user.eml,
        });

        const updateData: Record<string, unknown> = {
          user_id: user.id,
          status: subscription.status,
          currentPeriodEnd: subscription.current_billing_period?.ends_at
            ? new Date(subscription.current_billing_period.ends_at)
            : undefined,
          tier: subscription.status === 'active' ? 'premium' : 'free',
        };

        // Check if subscription is scheduled to cancel
        if (subscription.scheduled_change?.action === 'cancel') {
          updateData.cancelAtPeriodEnd = true;
          updateData.canceledAt = new Date();
          console.log(
            `[${requestId}] ⚠️ Subscription scheduled to cancel at period end`,
          );
        } else {
          updateData.cancelAtPeriodEnd = false;
        }

        // Update subscription in PostgreSQL
        const subscriptionRepo = createSubscriptionRepository({
          correlationId: requestId,
        });
        await subscriptionRepo.upsert(updateData);
        console.log(`[${requestId}] ✅ Updated subscription in database:`, {
          firebaseUid,
          userId: user.id,
          status: subscription.status,
          tier: updateData.tier,
          cancelAtPeriodEnd: updateData.cancelAtPeriodEnd,
          periodEnd: subscription.current_billing_period?.ends_at,
        });
        break;
      }

      case 'subscription.canceled': {
        const subscription = event.data;
        console.log(`[${requestId}] ❌ Subscription canceled:`, {
          subscriptionId: subscription.id,
          customerId: subscription.customer_id,
          canceledAt: subscription.canceled_at,
        });

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error(
            `[${requestId}] ❌ No firebase_uid in subscription custom_data`,
          );
          console.error(
            `[${requestId}] Subscription custom_data:`,
            JSON.stringify(subscription.custom_data),
          );
          break;
        }

        console.log(
          `[${requestId}] 🔍 Looking up user with Firebase UID:`,
          firebaseUid,
        );
        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) {
          console.error(
            `[${requestId}] ❌ User not found in PostgreSQL for Firebase UID:`,
            firebaseUid,
          );
          break;
        }

        console.log(`[${requestId}] ✅ Found user in PostgreSQL:`, {
          userId: user.id,
          email: user.eml,
        });

        // Update subscription to canceled
        const subscriptionRepo = createSubscriptionRepository({
          correlationId: requestId,
        });
        await subscriptionRepo.upsert({
          user_id: user.id,
          status: 'canceled',
          tier: 'free',
        });
        console.log(`[${requestId}] ✅ Subscription canceled in database:`, {
          firebaseUid,
          userId: user.id,
          tier: 'free',
        });

        // Handle premium expiration consequences (demote owners, revoke shares)
        const expirationResult = await handlePremiumExpiration(user.id, {});
        console.log(`[${requestId}] 🔄 Premium expiration handled:`, {
          userId: user.id,
          budgetsProcessed: expirationResult.budgetsProcessed,
          ownerDemotions: expirationResult.ownerDemotions,
          sharesRevoked: expirationResult.sharesRevoked,
          errors:
            expirationResult.errors.length > 0
              ? expirationResult.errors
              : undefined,
        });

        // Revoke all credits when subscription is canceled
        const creditsServiceForCancel = createCreditsService();

        try {
          const creditsRevoked =
            await creditsServiceForCancel.revokeCreditsOnSubscriptionCancel(
              user.id,
              firebaseUid,
              user.eml ?? '',
            );

          if (creditsRevoked > 0) {
            console.log(
              `[${requestId}] ✅ Revoked ${creditsRevoked} credits for user ${user.id} (subscription canceled)`,
            );
          } else {
            console.log(
              `[${requestId}] ℹ️ No credits to revoke for user ${user.id}`,
            );
          }
        } catch (error) {
          console.error(`[${requestId}] ❌ Failed to revoke credits:`, error);
          // Don't throw - subscription was canceled, revocation is secondary
        }

        // Disconnect all Plaid connections (unlink accounts + remove items)
        // Wrapped in transaction for atomicity of DB operations
        try {
          const plaidRepo = createPlaidRepository();
          const plaidItems = await plaidRepo.getItemsByUserId(user.id);

          if (plaidItems.length > 0) {
            // Best-effort remove each item from Plaid API (outside transaction - external call)
            const rateLimiter = getPlaidRateLimiter();
            const plaidService = new PlaidService(rateLimiter);
            const accessTokens = new Map<string, string>();

            for (const item of plaidItems) {
              try {
                const accessToken = await plaidRepo.getAccessToken(
                  user.id,
                  item.id,
                );
                if (accessToken) {
                  accessTokens.set(item.id, accessToken);
                  await plaidService.removeItem(accessToken);
                }
              } catch (plaidError) {
                console.warn(
                  `[${requestId}] ⚠️ Failed to remove Plaid item ${item.id} from API:`,
                  plaidError,
                );
              }
            }

            // Atomically clear all DB links and delete items
            await transaction(async (txClient) => {
              await txClient`
                UPDATE accounts a
                SET plaid_account_id = NULL
                FROM budget_access ba
                WHERE a.budget_id = ba.budget_id
                  AND ba.shared_with_user_id = ${user.id}::uuid
                  AND a.plaid_account_id IS NOT NULL
              `;

              const txPlaidRepo = createPlaidRepository(txClient);
              for (const item of plaidItems) {
                await txPlaidRepo.deleteItem(user.id, item.id);
              }
            });

            console.log(
              `[${requestId}] ✅ Disconnected ${plaidItems.length} Plaid item(s) for user ${user.id}`,
            );
          }
        } catch (error) {
          console.error(`[${requestId}] ❌ Failed to disconnect Plaid:`, error);
          // Don't throw - subscription cancellation is the primary action
        }

        break;
      }

      case 'transaction.payment_failed': {
        const transaction = event.data;
        console.log(`[${requestId}] 🚨 Payment failed:`, {
          transactionId: transaction.id,
          customerId: transaction.customer_id,
          attemptNumber: transaction.payments?.[0]?.attempt_number,
        });

        const firebaseUid = getFirebaseUidFromEvent(transaction);
        if (!firebaseUid) {
          console.error(
            `[${requestId}] ❌ No firebase_uid in transaction custom_data`,
          );
          console.error(
            `[${requestId}] Transaction custom_data:`,
            JSON.stringify(transaction.custom_data),
          );
          break;
        }

        console.log(
          `[${requestId}] 🔍 Looking up user with Firebase UID:`,
          firebaseUid,
        );
        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) {
          console.error(
            `[${requestId}] ❌ User not found in PostgreSQL for Firebase UID:`,
            firebaseUid,
          );
          break;
        }

        console.log(`[${requestId}] ✅ Found user in PostgreSQL:`, {
          userId: user.id,
          email: user.eml,
        });

        // Update subscription to past_due
        const subscriptionRepo = createSubscriptionRepository({
          correlationId: requestId,
        });
        await subscriptionRepo.upsert({
          user_id: user.id,
          status: 'past_due',
        });
        console.log(`[${requestId}] ⚠️ Set subscription to past_due:`, {
          firebaseUid,
          userId: user.id,
          transactionId: transaction.id,
        });
        break;
      }

      // Paddle uses adjustments for refunds/chargebacks, not transaction.refunded
      case 'adjustment.created':
      case 'adjustment.updated': {
        const adjustment = event.data;
        console.log(`[${requestId}] 💸 Adjustment ${event.event_type}:`, {
          adjustmentId: adjustment.id,
          transactionId: adjustment.transaction_id,
          subscriptionId:
            adjustment.subscription_id || 'NONE (one-time purchase)',
          action: adjustment.action,
          status: adjustment.status,
        });

        // Only process approved refunds and chargebacks
        if (adjustment.status !== 'approved') {
          console.log(
            `[${requestId}] ℹ️ Adjustment not yet approved, skipping (status: ${adjustment.status})`,
          );
          break;
        }

        if (
          adjustment.action !== 'refund' &&
          adjustment.action !== 'chargeback'
        ) {
          console.log(
            `[${requestId}] ℹ️ Adjustment is not a refund/chargeback, skipping (action: ${adjustment.action})`,
          );
          break;
        }

        // Check if this is a credit pack refund (no subscription_id)
        if (!adjustment.subscription_id) {
          // For credit pack refunds, we need to look up the user from the original transaction
          // Since adjustments don't have custom_data, we use the transaction_id to find the pack
          const creditsServiceForRefund = createCreditsService();

          try {
            // processRefund looks up the user and email from the credit_packs table via transaction_id
            await creditsServiceForRefund.processRefund(
              adjustment.transaction_id,
            );
            console.log(
              `[${requestId}] ✅ Credit pack ${adjustment.action} processed: ${adjustment.transaction_id}`,
            );
          } catch (error) {
            console.error(
              `[${requestId}] ❌ Failed to process ${adjustment.action}:`,
              error,
            );
            // Don't throw - acknowledge webhook
          }
        } else {
          console.log(
            `[${requestId}] ⚠️ Subscription ${adjustment.action} - no credit action needed`,
          );
        }

        break;
      }

      default:
        console.log(
          `[${requestId}] ⚠️ Unhandled Paddle event type:`,
          event.event_type,
        );
    }

    console.log(`[${requestId}] ✅ Webhook processed successfully`);
  } catch (error) {
    console.error(`[${requestId}] ❌ Error processing Paddle webhook:`, error);
    console.error(
      `[${requestId}] Error stack:`,
      error instanceof Error ? error.stack : 'No stack trace',
    );
    throw new HTTPException(500, { message: 'Webhook processing failed' });
  }

  return c.json({ received: true });
});

// NOTE: No /checkout endpoint needed for Paddle!
// Paddle.js handles checkout directly on the frontend

// Create customer portal session
// Note: Using requireAuth (not requirePremium) to allow cancelled/expired users to access portal
app.post('/portal', requireAuth, async (c) => {
  const paddle = getPaddleClient();
  const pgUserId = c.get('pgUserId');

  try {
    const options = getRepositoryOptions(c);
    const subscriptionRepo = createSubscriptionRepository(options);

    // Get subscription from PostgreSQL using pgUserId from auth middleware
    const subscription = await subscriptionRepo.findByUserId(pgUserId);
    if (!subscription?.customerId) {
      throw new HTTPException(404, { message: 'No subscription found' });
    }

    // Create Paddle customer portal session
    const portalSession: CustomerPortalSession =
      await paddle.customerPortalSessions.create(
        subscription.customerId,
        subscription.subscriptionId ? [subscription.subscriptionId] : [],
      );

    // Extract overview URL from portal session
    return c.json({ url: portalSession.urls.general.overview });
  } catch (error) {
    console.error('Error creating Paddle portal session:', error);
    if (error instanceof HTTPException) {
      throw error;
    }
    throw new HTTPException(500, {
      message: 'Failed to create portal session',
    });
  }
});

// Get subscription status
// Trusts webhooks as source of truth - no automatic Paddle API reconciliation
// For manual reconciliation, use the billing portal or admin tools
app.get('/status', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId');

  try {
    const options = getRepositoryOptions(c);
    const subscriptionRepo = createSubscriptionRepository(options);

    if (!pgUserId) {
      // No user means free tier, first-time subscriber
      return c.json({
        subscriptionStatus: 'none',
        subscriptionTier: 'free',
        isPremium: false,
        subscriptionPeriodEnd: null,
        receivedSignupCredits: false,
      });
    }

    // Get subscription details from repository using pgUserId
    const subscription = await subscriptionRepo.findByUserId(pgUserId);

    // Use SubscriptionService to get premium status (handles manual override)
    const subscriptionService = createSubscriptionService();
    const { isPremium, tier } =
      await subscriptionService.getSubscriptionStatus(pgUserId);

    // Get received_signup_credits flag directly from users table (not in v_users view)
    const [userFlags] = await sql<{ received_signup_credits: boolean }[]>`
      SELECT received_signup_credits FROM users WHERE id = ${pgUserId}
    `;

    return c.json({
      subscriptionStatus: subscription?.status || 'none',
      subscriptionTier: tier,
      isPremium,
      subscriptionPeriodEnd: subscription?.currentPeriodEnd || null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd || false,
      subscriptionId: subscription?.subscriptionId || null,
      receivedSignupCredits: userFlags?.received_signup_credits ?? false,
      manualPremiumOverride: subscription?.manualPremiumOverride || false,
      manualPremiumReason: subscription?.manualPremiumReason || null,
    });
  } catch (error) {
    console.error('Error getting subscription status:', error);
    throw new HTTPException(500, {
      message: 'Failed to get subscription status',
    });
  }
});

// NOTE: No /checkout-success endpoint needed for Paddle!
// Paddle.js handles success via overlay callback on frontend

export default app;
