/**
 * Stripe Webhook Handler
 * POST /api/subscription/webhook
 */

import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { getStripeClient } from '@/lib/services/stripe-client';
import { adminDb, Timestamp } from '@/lib/firebase-admin';
import type Stripe from 'stripe';

// Increase body size limit for webhook payloads
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const stripe = getStripeClient();
  const body = await request.text();
  const headersList = await headers();
  const signature = headersList.get('stripe-signature');

  if (!signature) {
    return NextResponse.json(
      { error: 'No signature provided' },
      { status: 400 }
    );
  }

  let event: Stripe.Event;

  try {
    // Verify webhook signature
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('STRIPE_WEBHOOK_SECRET not configured');
      return NextResponse.json(
        { error: 'Webhook not configured' },
        { status: 500 }
      );
    }

    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err: any) {
    console.error(`Webhook signature verification failed: ${err.message}`);
    return NextResponse.json(
      { error: 'Invalid signature' },
      { status: 400 }
    );
  }

  // Handle the event
  try {
    switch (event.type) {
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

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Webhook handler error:', error);
    return NextResponse.json(
      { error: 'Webhook handler failed' },
      { status: 500 }
    );
  }
}

/**
 * Handle subscription updated/created events
 */
async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  // Get the Firebase user ID from the subscription metadata
  const userId = subscription.metadata?.userId;
  if (!userId) {
    console.error('No userId found in subscription metadata');
    return;
  }

  // Get the customer email from Stripe
  const stripe = getStripeClient();
  const customer = await stripe.customers.retrieve(subscription.customer as string) as Stripe.Customer;
  const email = customer.email || '';

  // Determine tier based on status
  const tier = subscription.status === 'active' || subscription.status === 'trialing'
    ? 'premium'
    : 'free';

  // Create/update subscription document
  const subscriptionData = {
    stripeCustomerId: subscription.customer,
    subscriptionId: subscription.id,
    status: subscription.status,
    tier,
    email,
    priceId: subscription.items.data[0].price.id,
    productId: subscription.items.data[0].price.product as string,
    currentPeriodStart: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000)),
    currentPeriodEnd: Timestamp.fromDate(new Date(subscription.billing_cycle_anchor * 1000 + 30 * 24 * 60 * 60 * 1000)),
    cancelAtPeriodEnd: subscription.cancel_at_period_end || false,
    canceledAt: subscription.canceled_at
      ? Timestamp.fromDate(new Date(subscription.canceled_at * 1000))
      : null,
    createdAt: Timestamp.fromDate(new Date(subscription.created * 1000)),
    updatedAt: Timestamp.now(),
  };

  await adminDb.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });

  console.log(`Subscription updated for user ${userId}: ${subscription.status}`);
}

/**
 * Handle subscription deleted
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  // Get the Firebase user ID from the subscription metadata
  const userId = subscription.metadata?.userId;
  if (!userId) {
    console.error('No userId found in subscription metadata');
    return;
  }

  // Update subscription to canceled/free tier
  const subscriptionData = {
    status: 'canceled',
    tier: 'free',
    canceledAt: subscription.ended_at
      ? Timestamp.fromDate(new Date(subscription.ended_at * 1000))
      : Timestamp.now(),
    updatedAt: Timestamp.now(),
  };

  await adminDb.collection('subscriptions').doc(userId).update(subscriptionData);

  console.log(`Subscription canceled for user ${userId}`);
}

/**
 * Handle payment succeeded (renewal)
 */
async function handlePaymentSucceeded(invoice: Stripe.Invoice) {
  // Access subscription from invoice lines
  const subscriptionId = invoice.lines?.data?.[0]?.subscription as string;
  if (!subscriptionId) return;

  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  await handleSubscriptionUpdated(subscription);

  console.log(`Payment succeeded for subscription ${subscriptionId}`);
}

/**
 * Handle payment failed
 */
async function handlePaymentFailed(invoice: Stripe.Invoice) {
  // Access subscription from invoice lines
  const subscriptionId = invoice.lines?.data?.[0]?.subscription as string;
  if (!subscriptionId) return;

  // Get subscription to find userId
  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const userId = subscription.metadata?.userId;

  if (!userId) {
    console.error('No userId found in subscription metadata');
    return;
  }

  // Update subscription status to reflect payment failure
  await adminDb.collection('subscriptions').doc(userId).update({
    paymentStatus: 'failed',
    lastPaymentFailure: Timestamp.now(),
    updatedAt: Timestamp.now(),
  });

  console.log(`Payment failed for subscription ${subscriptionId}`);
}

// Handle CORS preflight requests
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}