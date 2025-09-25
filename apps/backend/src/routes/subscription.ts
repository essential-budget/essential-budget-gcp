import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { getStripeClient } from '../lib/services/stripe-client';
import { adminDb, Timestamp } from '../lib/firebase-admin';
import { requireAuth, requirePremium } from '../middleware/auth';
import type Stripe from 'stripe';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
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

        const subscriptionDoc = {
          stripeCustomerId: customerId,
          status: 'active',
          subscriptionId: subscription.id,
          tier: 'premium',
          currentPeriodEnd: billingPeriodEnd ? Timestamp.fromMillis(billingPeriodEnd * 1000) : null,
          currentPeriodStart: Timestamp.now(),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          cancelAtPeriodEnd: false,
          email: customer.email,
        };

        // Create or update subscription document
        await adminDb.collection('subscriptions').doc(userId).set(subscriptionDoc, { merge: true });
        console.log('Created/updated subscription document for:', userId);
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

        const updateDoc: Record<string, unknown> = {
          status: subscription.status,
          subscriptionId: subscription.id,
          updatedAt: Timestamp.now(),
          cancelAtPeriodEnd: subscription.cancel_at_period_end,
        };

        if (billingPeriodEnd) {
          updateDoc.currentPeriodEnd = Timestamp.fromMillis(billingPeriodEnd * 1000);
        }

        // Update tier based on status
        if (subscription.status === 'active') {
          updateDoc.tier = 'premium';
        } else if (['canceled', 'past_due', 'unpaid'].includes(subscription.status)) {
          updateDoc.tier = 'free';
        }

        // If subscription is set to cancel at period end, it's still active until then
        if (subscription.cancel_at_period_end && subscription.status === 'active') {
          updateDoc.status = 'active'; // Keep as active until period ends
          updateDoc.canceledAt = Timestamp.now();
        }

        // Update the subscriptions collection (not users)
        await adminDb.collection('subscriptions').doc(userId).update(updateDoc);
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

        const updateDoc = {
          status: 'canceled',
          tier: 'free',
          updatedAt: Timestamp.now(),
        };

        // Update the subscriptions collection
        await adminDb.collection('subscriptions').doc(userId).update(updateDoc);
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

        // Update the subscriptions collection
        await adminDb.collection('subscriptions').doc(userId).update({
          status: 'past_due',
          updatedAt: Timestamp.now(),
          lastPaymentFailure: Timestamp.now(),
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
    let customerId: string;

    // Check subscriptions collection for existing customer ID
    const subscriptionDoc = await adminDb.collection('subscriptions').doc(user.uid).get();
    const subscriptionData = subscriptionDoc.exists ? subscriptionDoc.data() : null;

    if (subscriptionData?.stripeCustomerId) {
      customerId = subscriptionData.stripeCustomerId;
    } else {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: {
          userId: user.uid,
        },
      });
      customerId = customer.id;

      // Store customer ID in subscriptions collection
      await adminDb.collection('subscriptions').doc(user.uid).set({
        stripeCustomerId: customerId,
        email: user.email,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        tier: 'free',
        status: 'inactive',
      }, { merge: true });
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
    // Get stripeCustomerId from subscriptions collection
    const subscriptionDoc = await adminDb.collection('subscriptions').doc(user.uid).get();

    if (!subscriptionDoc.exists) {
      throw new HTTPException(404, { message: 'No subscription found' });
    }

    const subscriptionData = subscriptionDoc.data()!;

    if (!subscriptionData.stripeCustomerId) {
      throw new HTTPException(404, { message: 'No customer found' });
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: subscriptionData.stripeCustomerId,
      return_url: `${process.env.FRONTEND_URL}/subscription`,
    });

    return c.json({ url: session.url });
  } catch (error) {
    console.error('Error creating portal session:', error);
    throw new HTTPException(500, { message: 'Failed to create portal session' });
  }
});

// Get subscription status
app.get('/status', requirePremium, async (c) => {
  const user = c.get('user');

  try {
    // Read from subscriptions collection
    const subscriptionDoc = await adminDb.collection('subscriptions').doc(user.uid).get();

    if (!subscriptionDoc.exists) {
      // No subscription means free tier
      return c.json({
        subscriptionStatus: 'none',
        subscriptionTier: 'free',
        isPremium: false,
        subscriptionPeriodEnd: null,
      });
    }

    const data = subscriptionDoc.data()!;
    const isPremium = data.tier === 'premium' && data.status === 'active';

    return c.json({
      subscriptionStatus: data.status || 'none',
      subscriptionTier: data.tier || 'free',
      isPremium,
      subscriptionPeriodEnd: data.currentPeriodEnd?.toDate() || null,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd || false,
      subscriptionId: data.subscriptionId || null,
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