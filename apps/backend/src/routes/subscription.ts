import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getStripeClient } from '../lib/services/stripe-client';
import { requireAuth, requirePremium } from '../middleware/auth';
import { createSubscriptionRepository } from '../repositories/subscription.repository';
import { createUserRepository } from '../repositories/user.repository';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type Stripe from 'stripe';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Webhook endpoint (no auth, verified by Stripe signature)
app.post('/webhook', async (c) => {
  console.log('====== WEBHOOK RECEIVED ======');
  const stripe = getStripeClient();
  const body = await c.req.text();
  const signature = c.req.header('stripe-signature');

  console.log('Webhook headers:', {
    hasSignature: !!signature,
    signaturePrefix: signature?.substring(0, 20),
  });

  if (!signature) {
    throw new HTTPException(400, { message: 'No signature provided' });
  }

  let event: Stripe.Event;

  try {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('STRIPE_WEBHOOK_SECRET not configured');
      throw new HTTPException(500, { message: 'Webhook not configured' });
    }

    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
    console.log('Event verified:', event.type, event.id);
  } catch (err) {
    const error = err as Error;
    console.error('Webhook signature verification failed:', error.message);
    throw new HTTPException(400, { message: `Webhook Error: ${error.message}` });
  }

  console.log('Processing event type:', event.type);

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        console.log('Checkout completed for customer:', session.customer);

        if (!session.customer || !session.subscription) {
          console.error('Missing customer or subscription in session');
          break;
        }

        const subscription = await stripe.subscriptions.retrieve(session.subscription as string);
        const customer = await stripe.customers.retrieve(session.customer as string);

        if (customer.deleted) {
          console.error('Customer was deleted');
          break;
        }

        const customerId = typeof customer === 'string' ? customer : customer.id;
        const userId = customer.metadata?.userId;

        if (!userId) {
          console.error('No Firebase user ID found in customer metadata');
          break;
        }

        const subscriptionItem = subscription.items.data[0];
        // const billingPeriodStart = subscriptionItem?.current_period_start;
        const billingPeriodEnd = subscriptionItem?.current_period_end;

        // Get user from PostgreSQL
        const userRepo = createUserRepository();
        const user = await userRepo.findByFirebaseUid(userId);
        if (!user) {
          console.error('User not found in PostgreSQL:', userId);
          break;
        }

        const subscriptionData = {
          user_id: user.id,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscription.id,
          status: 'active',
          tier: 'premium' as const,
          currentPeriodEnd: billingPeriodEnd ? new Date(billingPeriodEnd * 1000) : undefined,
          currentPeriodStart: new Date(),
          cancelAtPeriodEnd: false,
          email: customer.email || undefined,
        };

        // Create or update subscription in PostgreSQL
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert(subscriptionData);
        console.log('Created/updated subscription for:', userId);
        break;
      }

      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        console.log('Subscription updated:', subscription.id, 'Status:', subscription.status);

        const customer = await stripe.customers.retrieve(subscription.customer as string);
        if (customer.deleted) {
          console.error('Customer was deleted');
          break;
        }

        const userId = customer.metadata?.userId;
        if (!userId) {
          console.error('No Firebase user ID found in customer metadata:', customer.metadata);
          break;
        }

        const subscriptionItem = subscription.items.data[0];
        const billingPeriodEnd = subscriptionItem?.current_period_end;

        // Get user from PostgreSQL
        const userRepo = createUserRepository();
        const user = await userRepo.findByFirebaseUid(userId);
        if (!user) {
          console.error('User not found in PostgreSQL:', userId);
          break;
        }

        const updateData: Record<string, unknown> = {
          user_id: user.id,
          stripeSubscriptionId: subscription.id,
          status: subscription.status,
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        };

        if (billingPeriodEnd) {
          updateData.currentPeriodEnd = new Date(billingPeriodEnd * 1000);
        }

        // Update tier based on status
        if (subscription.status === 'active') {
          updateData.tier = 'premium';
        } else if (['canceled', 'past_due', 'unpaid'].includes(subscription.status)) {
          updateData.tier = 'free';
        }

        // If subscription is set to cancel at period end, it's still active until then
        if (subscription.cancel_at_period_end && subscription.status === 'active') {
          updateData.canceledAt = new Date();
        }

        // Update subscription in PostgreSQL
        const subscriptionRepo = createSubscriptionRepository();
        await subscriptionRepo.upsert(updateData);
        console.log('Updated subscription for user:', userId, 'Status:', subscription.status, 'Cancel at period end:', subscription.cancel_at_period_end);
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        console.log('Subscription deleted:', subscription.id);

        const customer = await stripe.customers.retrieve(subscription.customer as string);
        if (customer.deleted) {
          console.error('Customer was deleted');
          break;
        }

        const userId = customer.metadata?.userId;
        if (!userId) {
          console.error('No Firebase user ID found in customer metadata:', customer.metadata);
          break;
        }

        // Get user from PostgreSQL
        const userRepo3 = createUserRepository();
        const user = await userRepo3.findByFirebaseUid(userId);
        if (!user) {
          console.error('User not found in PostgreSQL:', userId);
          break;
        }

        // Update subscription in PostgreSQL
        const subscriptionRepo3 = createSubscriptionRepository();
        await subscriptionRepo3.upsert({
          user_id: user.id,
          status: 'canceled',
          tier: 'free',
        });
        console.log('Subscription canceled for user:', userId);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        console.log('Payment failed for invoice:', invoice.id);

        // Access subscription from invoice lines
        const subscriptionId = invoice.lines?.data?.[0]?.subscription as string;
        if (!subscriptionId) {
          console.error('No subscription ID found in invoice - cannot process payment failure');
          throw new Error('Missing subscription ID in invoice');
        }

        const subscription = await stripe.subscriptions.retrieve(subscriptionId as string);
        const customer = await stripe.customers.retrieve(subscription.customer as string);

        if (customer.deleted) {
          console.error('Customer was deleted');
          break;
        }

        const userId = customer.metadata?.userId;
        if (!userId) {
          console.error('No Firebase user ID found in customer metadata:', customer.metadata);
          break;
        }

        // Get user from PostgreSQL
        const userRepo4 = createUserRepository();
        const user2 = await userRepo4.findByFirebaseUid(userId);
        if (!user2) {
          console.error('User not found in PostgreSQL:', userId);
          break;
        }

        // Update subscription in PostgreSQL
        const subscriptionRepo4 = createSubscriptionRepository();
        await subscriptionRepo4.upsert({
          user_id: user2.id,
          status: 'past_due',
        });
        console.log('Set subscription to past_due for user:', userId);
        break;
      }

      default:
        console.log('Unhandled event type:', event.type);
    }
  } catch (error) {
    console.error('Error processing webhook:', error);
    throw new HTTPException(500, { message: 'Webhook processing failed' });
  }

  return c.json({ received: true });
});

// Create checkout session
app.post('/checkout', requireAuth, async (c) => {
  const stripe = getStripeClient();
  const user = c.get('user');
  const { priceId } = await c.req.json();

  if (!priceId) {
    throw new HTTPException(400, { message: 'Price ID is required' });
  }

  try {
    const options = getRepositoryOptions(c);
    const userRepo = createUserRepository(options);
    const subscriptionRepo = createSubscriptionRepository(options);

    let customerId: string;

    // Get user from PostgreSQL
    const dbUser = await userRepo.findByFirebaseUid(user.uid);
    if (!dbUser) {
      throw new HTTPException(404, { message: 'User not found' });
    }

    // Check subscriptions table for existing customer ID
    const subscription = await subscriptionRepo.findByUserId(dbUser.id);

    if (subscription?.stripeCustomerId) {
      customerId = subscription.stripeCustomerId;
    } else {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: {
          userId: user.uid,
        },
      });
      customerId = customer.id;

      // Store customer ID in PostgreSQL
      await subscriptionRepo.upsert({
        user_id: dbUser.id,
        stripeCustomerId: customerId,
        email: user.email,
        tier: 'free',
        status: 'inactive',
      });
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      mode: 'subscription',
      success_url: `${process.env.FRONTEND_URL}/subscription/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.FRONTEND_URL}/subscription/canceled`,
      metadata: {
        userId: user.uid,
      },
    });

    return c.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('Error creating checkout session:', error);
    throw new HTTPException(500, { message: 'Failed to create checkout session' });
  }
});

// Create billing portal session
app.post('/portal', requirePremium, async (c) => {
  const stripe = getStripeClient();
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
    if (!subscription?.stripeCustomerId) {
      throw new HTTPException(404, { message: 'No subscription found' });
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: subscription.stripeCustomerId,
      return_url: `${process.env.FRONTEND_URL}/subscription`,
    });

    return c.json({ url: session.url });
  } catch (error) {
    console.error('Error creating portal session:', error);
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
      subscriptionId: subscription?.stripeSubscriptionId || null,
    });
  } catch (error) {
    console.error('Error getting subscription status:', error);
    throw new HTTPException(500, { message: 'Failed to get subscription status' });
  }
});

// Verify checkout success
app.post('/checkout-success', requirePremium, async (c) => {
  const { sessionId } = await c.req.json();
  const stripe = getStripeClient();

  if (!sessionId) {
    throw new HTTPException(400, { message: 'Session ID is required' });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (!session.customer || !session.subscription) {
      throw new HTTPException(400, { message: 'Invalid session' });
    }

    return c.json({
      success: true,
      customerId: session.customer,
      subscriptionId: session.subscription,
    });
  } catch (error) {
    console.error('Error retrieving checkout session:', error);
    throw new HTTPException(500, { message: 'Failed to verify checkout session' });
  }
});

export default app;