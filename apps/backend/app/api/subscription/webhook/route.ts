/**
 * Stripe Webhook Handler
 * POST /api/subscription/webhook
 * 
 * Handles Stripe webhook events for subscription lifecycle
 */

import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import Stripe from 'stripe';
import { verifyWebhookSignature, getStripeClient } from '@/lib/services/stripe-client';
import { adminDb, Timestamp } from '@/lib/firebase-admin';

// Disable body parsing for webhook signature verification
export const runtime = 'nodejs';

/**
 * Handle checkout session completed
 */
async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  const userId = session.metadata?.userId;
  if (!userId) {
    console.error('No userId in checkout session metadata');
    return;
  }

  const stripe = getStripeClient();
  
  // Retrieve the subscription
  const subscriptionId = session.subscription as string;
  const subscriptionResponse = await stripe.subscriptions.retrieve(subscriptionId);
  const subscription = subscriptionResponse as Stripe.Subscription;
  
  // Update user in Firestore  
  await adminDb.collection('users').doc(userId).set({
    stripeCustomerId: session.customer as string,
    subscription: {
      status: subscription.status,
      source: 'stripe',
      productId: subscription.items.data[0].price.product as string,
      priceId: subscription.items.data[0].price.id,
      subscriptionId: subscription.id,
      // Store billing cycle anchor as the start date
      currentPeriodStart: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000)),
      // Calculate end date based on interval (assuming monthly for now)
      currentPeriodEnd: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000 + 30 * 24 * 60 * 60 * 1000)),
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
      updatedAt: Timestamp.now(),
      tier: 'premium',
    },
    updatedAt: Timestamp.now(),
  }, { merge: true });
  
  console.log(`Subscription activated for user ${userId}`);
}

/**
 * Handle subscription updated
 */
async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  // Find user by Stripe customer ID
  const userQuery = await adminDb.collection('users')
    .where('stripeCustomerId', '==', subscription.customer)
    .limit(1)
    .get();
  
  if (userQuery.empty) {
    console.error(`No user found for Stripe customer ${subscription.customer}`);
    return;
  }
  
  const userDoc = userQuery.docs[0];
  
  // Determine tier based on status
  const tier = subscription.status === 'active' || subscription.status === 'trialing' 
    ? 'premium' 
    : 'free';
  
  // Update subscription status
  await userDoc.ref.update({
    subscription: {
      status: subscription.status,
      source: 'stripe',
      productId: subscription.items.data[0].price.product as string,
      priceId: subscription.items.data[0].price.id,
      subscriptionId: subscription.id,
      // Store billing cycle anchor as the start date
      currentPeriodStart: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000)),
      // Calculate end date based on interval (assuming monthly for now)
      currentPeriodEnd: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000 + 30 * 24 * 60 * 60 * 1000)),
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
      canceledAt: subscription.canceled_at 
        ? Timestamp.fromDate(new Date(subscription.canceled_at * 1000))
        : null,
      updatedAt: Timestamp.now(),
      tier,
    },
    updatedAt: Timestamp.now(),
  });
  
  console.log(`Subscription updated for user ${userDoc.id}: ${subscription.status}`);
}

/**
 * Handle subscription deleted
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  // Find user by Stripe customer ID
  const userQuery = await adminDb.collection('users')
    .where('stripeCustomerId', '==', subscription.customer)
    .limit(1)
    .get();
  
  if (userQuery.empty) {
    console.error(`No user found for Stripe customer ${subscription.customer}`);
    return;
  }
  
  const userDoc = userQuery.docs[0];
  
  // Update subscription to canceled/free tier
  await userDoc.ref.update({
    subscription: {
      status: 'canceled',
      source: 'stripe',
      subscriptionId: subscription.id,
      canceledAt: subscription.ended_at ? Timestamp.fromDate(new Date(subscription.ended_at * 1000)) : Timestamp.now(),
      updatedAt: Timestamp.now(),
      tier: 'free',
    },
    updatedAt: Timestamp.now(),
  });
  
  console.log(`Subscription canceled for user ${userDoc.id}`);
}

/**
 * Handle payment succeeded (renewal)
 */
async function handlePaymentSucceeded(invoice: Stripe.Invoice) {
  const subscriptionId = invoice.parent?.subscription_details?.subscription;
  if (!subscriptionId) return;
  
  const stripe = getStripeClient();
  const subscriptionResponse = await stripe.subscriptions.retrieve(subscriptionId as string);
  const subscription = subscriptionResponse as Stripe.Subscription;
  await handleSubscriptionUpdated(subscription);
  
  console.log(`Payment succeeded for subscription ${subscriptionId}`);
}

/**
 * Handle payment failed
 */
async function handlePaymentFailed(invoice: Stripe.Invoice) {
  const customerId = invoice.customer as string;
  if (!customerId) return;
  
  // Find user by Stripe customer ID
  const userQuery = await adminDb.collection('users')
    .where('stripeCustomerId', '==', customerId)
    .limit(1)
    .get();
  
  if (userQuery.empty) {
    console.error(`No user found for Stripe customer ${customerId}`);
    return;
  }
  
  const userDoc = userQuery.docs[0];
  
  // Update subscription status to past_due
  await userDoc.ref.update({
    'subscription.status': 'past_due',
    'subscription.paymentFailed': true,
    'subscription.paymentFailedAt': Timestamp.now(),
    'subscription.updatedAt': Timestamp.now(),
  });
  
  console.log(`Payment failed for user ${userDoc.id}`);
}

/**
 * Main webhook handler
 */
export async function POST(request: NextRequest) {
  try {
    // Get the raw body for signature verification
    const body = await request.text();
    
    // Get the signature from headers
    const headersList = await headers();
    const signature = headersList.get('stripe-signature');
    
    if (!signature) {
      return NextResponse.json(
        { error: 'Missing stripe-signature header' },
        { status: 400 }
      );
    }
    
    // Get webhook secret from environment
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('STRIPE_WEBHOOK_SECRET not configured');
      return NextResponse.json(
        { error: 'Webhook secret not configured' },
        { status: 500 }
      );
    }
    
    // Verify the webhook signature
    let event: Stripe.Event;
    try {
      event = verifyWebhookSignature(body, signature, webhookSecret);
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return NextResponse.json(
        { error: 'Invalid signature' },
        { status: 400 }
      );
    }
    
    // Handle the event based on type
    console.log(`Processing webhook event: ${event.type}`);
    
    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(event.data.object as Stripe.Subscription);
        break;
      
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      
      case 'invoice.payment_succeeded':
        await handlePaymentSucceeded(event.data.object as Stripe.Invoice);
        break;
      
      case 'invoice.payment_failed':
        await handlePaymentFailed(event.data.object as Stripe.Invoice);
        break;
      
      case 'customer.subscription.trial_will_end':
        // Handle trial ending notification (3 days before)
        console.log('Trial will end soon for subscription:', event.data.object);
        break;
      
      default:
        console.log(`Unhandled event type: ${event.type}`);
    }
    
    // Return success response
    return NextResponse.json({ received: true }, { status: 200 });
  } catch (error) {
    console.error('Webhook handler error:', error);
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}