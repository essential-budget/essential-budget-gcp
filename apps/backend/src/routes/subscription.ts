import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getPaddleClient, verifyPaddleWebhook } from '../lib/services/paddle-client';
import { requireAuth, requirePremium } from '../middleware/auth';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { createUserRepository } from '../repositories/user.repository';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { CustomerPortalSession } from '@paddle/paddle-node-sdk';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * Extract Firebase UID from webhook event data
 * Follows CLAUDE.md Rule #2: ONE function to avoid duplication
 */
function getFirebaseUidFromEvent(eventData: { custom_data?: { firebase_uid?: string } }): string | null {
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
  console.log('====== PADDLE WEBHOOK RECEIVED ======');
  const body = await c.req.text();
  const signature = c.req.header('Paddle-Signature');

  console.log('Webhook headers:', {
    hasSignature: !!signature,
    signaturePrefix: signature?.substring(0, 20),
  });

  if (!signature) {
    throw new HTTPException(400, { message: 'No Paddle-Signature provided' });
  }

  // Verify webhook signature
  try {
    const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('PADDLE_WEBHOOK_SECRET not configured');
      throw new HTTPException(500, { message: 'Webhook not configured' });
    }

    const isValid = verifyPaddleWebhook(body, signature, webhookSecret);
    if (!isValid) {
      console.error('Paddle webhook signature verification failed');
      throw new HTTPException(400, { message: 'Invalid webhook signature' });
    }

    console.log('Paddle webhook signature verified');
  } catch (err) {
    const error = err as Error;
    console.error('Webhook verification error:', error.message);
    throw new HTTPException(400, { message: `Webhook Error: ${error.message}` });
  }

  // Parse the webhook event
  const event = JSON.parse(body);
  console.log('Processing Paddle event:', event.event_type, event.event_id);

  try {
    switch (event.event_type) {
      case 'transaction.completed': {
        const transaction = event.data;
        console.log('Transaction completed:', transaction.id);

        const firebaseUid = getFirebaseUidFromEvent(transaction);
        if (!firebaseUid) {
          console.error('No firebase_uid in transaction custom_data');
          break;
        }

        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) break;

        // Initial subscription creation (full details come in subscription.created)
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert({
          user_id: user.id,
          customerId: transaction.customer_id,
          transactionId: transaction.id,
          status: 'active',
          tier: 'premium',
          source: 'paddle',
        });
        console.log('Created subscription for:', firebaseUid);
        break;
      }

      case 'subscription.created': {
        const subscription = event.data;
        console.log('Subscription created:', subscription.id);

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error('No firebase_uid in subscription custom_data');
          break;
        }

        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) break;

        // Store full subscription details
        const subscriptionRepo = createSubscriptionRepository();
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
        console.log('Updated subscription details for:', firebaseUid);
        break;
      }

      case 'subscription.updated': {
        const subscription = event.data;
        console.log('Subscription updated:', subscription.id, 'Status:', subscription.status);

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error('No firebase_uid in subscription custom_data');
          break;
        }

        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) break;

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
        } else {
          updateData.cancelAtPeriodEnd = false;
        }

        // Update subscription in PostgreSQL
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert(updateData);
        console.log(
          'Updated subscription for user:',
          firebaseUid,
          'Status:',
          subscription.status,
          'Scheduled change:',
          subscription.scheduled_change?.action || 'none'
        );
        break;
      }

      case 'subscription.canceled': {
        const subscription = event.data;
        console.log('Subscription canceled:', subscription.id);

        const firebaseUid = getFirebaseUidFromEvent(subscription);
        if (!firebaseUid) {
          console.error('No firebase_uid in subscription custom_data');
          break;
        }

        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) break;

        // Update subscription to canceled
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert({
          user_id: user.id,
          status: 'canceled',
          tier: 'free',
        });
        console.log('Subscription canceled for user:', firebaseUid);
        break;
      }

      case 'transaction.payment_failed': {
        const transaction = event.data;
        console.log('Payment failed for transaction:', transaction.id);

        const firebaseUid = getFirebaseUidFromEvent(transaction);
        if (!firebaseUid) {
          console.error('No firebase_uid in transaction custom_data');
          break;
        }

        const user = await getUserFromFirebaseUid(firebaseUid);
        if (!user) break;

        // Update subscription to past_due
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert({
          user_id: user.id,
          status: 'past_due',
        });
        console.log('Set subscription to past_due for user:', firebaseUid);
        break;
      }

      default:
        console.log('Unhandled Paddle event type:', event.event_type);
    }
  } catch (error) {
    console.error('Error processing Paddle webhook:', error);
    throw new HTTPException(500, { message: 'Webhook processing failed' });
  }

  return c.json({ received: true });
});

// NOTE: No /checkout endpoint needed for Paddle!
// Paddle.js handles checkout directly on the frontend

// Create customer portal session
app.post('/portal', requirePremium, async (c) => {
  const paddle = getPaddleClient();
  const user = c.get('user');

  try {
    const options = getRepositoryOptions(c);
    const userRepo = createUserRepository(options);
    const subscriptionRepo = createSubscriptionRepository(options);

    // Get user from PostgreSQL
    const dbUser = await userRepo.findByFirebaseUid(user.uid);
    if (!dbUser) {
      throw new HTTPException(404, { message: 'User not found' });
    }

    // Get subscription from PostgreSQL
    const subscription = await subscriptionRepo.findByUserId(dbUser.id);
    if (!subscription?.customerId) {
      throw new HTTPException(404, { message: 'No subscription found' });
    }

    // Create Paddle customer portal session
    const portalSession: CustomerPortalSession = await paddle.customerPortalSessions.create(
      subscription.customerId,
      subscription.subscriptionId ? [subscription.subscriptionId] : []
    );

    // Extract overview URL from portal session
    return c.json({ url: portalSession.urls.general.overview });
  } catch (error) {
    console.error('Error creating Paddle portal session:', error);
    throw new HTTPException(500, { message: 'Failed to create portal session' });
  }
});

// Get subscription status
app.get('/status', requireAuth, async (c) => {
  const user = c.get('user');

  try {
    const options = getRepositoryOptions(c);
    const userRepo = createUserRepository(options);
    const subscriptionRepo = createSubscriptionRepository(options);

    // Get user from PostgreSQL
    const dbUser = await userRepo.findByFirebaseUid(user.uid);
    if (!dbUser) {
      // No user means free tier
      return c.json({
        subscriptionStatus: 'none',
        subscriptionTier: 'free',
        isPremium: false,
        subscriptionPeriodEnd: null,
      });
    }

    // Use SubscriptionService to get premium status (handles manual override)
    const subscriptionService = createSubscriptionService();
    const { isPremium, tier } = await subscriptionService.getSubscriptionStatus(dbUser.id);

    // Get subscription details from repository for additional info
    const subscription = await subscriptionRepo.findByUserId(dbUser.id);

    return c.json({
      subscriptionStatus: subscription?.status || 'none',
      subscriptionTier: tier,
      isPremium,
      subscriptionPeriodEnd: subscription?.currentPeriodEnd || null,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd || false,
      subscriptionId: subscription?.subscriptionId || null,
    });
  } catch (error) {
    console.error('Error getting subscription status:', error);
    throw new HTTPException(500, { message: 'Failed to get subscription status' });
  }
});

// NOTE: No /checkout-success endpoint needed for Paddle!
// Paddle.js handles success via overlay callback on frontend

export default app;