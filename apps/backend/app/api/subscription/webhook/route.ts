/**
 * Stripe Webhook Handler
 * POST /api/subscription/webhook
 *
 * IMPORTANT: This code uses Stripe API version 2025-08-27.basil
 * In this API version, subscription.current_period_start/end are DEPRECATED.
 * Billing periods are now stored on subscription.items.data[0].current_period_start/end
 * DO NOT change this back to the old structure.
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
  console.log('====== WEBHOOK RECEIVED ======');
  const stripe = getStripeClient();
  const body = await request.text();
  const headersList = await headers();
  const signature = headersList.get('stripe-signature');

  console.log('Webhook headers:', {
    hasSignature: !!signature,
    signaturePrefix: signature?.substring(0, 20),
  });

  if (!signature) {
    console.error('No Stripe signature provided in headers');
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

    // Log for debugging
    console.log('Webhook signature verification:', {
      signaturePresent: !!signature,
      secretPresent: !!webhookSecret,
      bodyLength: body.length,
      secretPrefix: webhookSecret.substring(0, 10),
    });

    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
    console.log(`✅ Webhook event verified: ${event.type}`);
  } catch (err) {
    const error = err as Error & { type?: string };
    console.error(`Webhook signature verification failed:`, {
      error: error.message,
      type: error.type,
      signature: signature?.substring(0, 20),
    });
    return NextResponse.json(
      { error: 'Invalid signature' },
      { status: 401 }
    );
  }

  // Skip idempotency check for now - the webhook_events collection isn't properly configured
  // This can be re-enabled once proper Firebase Admin authentication is set up
  console.log(`Processing event ${event.id} of type ${event.type}`);

  try {
    // Handle the event
    console.log(`Processing event type: ${event.type}`);
    console.log(`Event ID: ${event.id}`);
    console.log(`Event created: ${new Date(event.created * 1000).toISOString()}`);
    console.log(`Event data object type: ${event.data.object.object}`);

    switch (event.type) {
      case 'checkout.session.completed':
        console.log('Processing checkout.session.completed');
        console.log('Session object preview:', {
          id: (event.data.object as any).id,
          customer: (event.data.object as any).customer,
          metadata: (event.data.object as any).metadata,
          client_reference_id: (event.data.object as any).client_reference_id,
        });
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        console.log(`Processing ${event.type} for subscription:`, (event.data.object as Stripe.Subscription).id);
        await handleSubscriptionUpdated(event.data.object as Stripe.Subscription);
        break;

      case 'customer.subscription.deleted':
        console.log('Processing customer.subscription.deleted');
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;

      case 'invoice.payment_succeeded':
        console.log('Processing invoice.payment_succeeded');
        await handlePaymentSucceeded(event.data.object as Stripe.Invoice);
        break;

      case 'invoice.payment_failed':
        console.log('Processing invoice.payment_failed');
        await handlePaymentFailed(event.data.object as Stripe.Invoice);
        break;

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    console.log(`Successfully processed event ${event.id} of type ${event.type}`);
    return NextResponse.json({ received: true });

  } catch (error) {
    console.error(`Failed to process webhook event ${event.id}:`, error);

    // Return 500 to trigger Stripe retry
    return NextResponse.json(
      { error: 'Webhook processing failed', eventId: event.id },
      { status: 500 }
    );
  }
}

/**
 * Handle checkout session completed
 */
async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  console.log('=== CHECKOUT COMPLETED HANDLER START ===');
  console.log('Session ID:', session.id);
  console.log('Session metadata:', JSON.stringify(session.metadata, null, 2));
  console.log('Client reference ID:', session.client_reference_id);
  console.log('Customer:', session.customer);
  console.log('Customer email:', session.customer_email);
  console.log('Subscription ID:', session.subscription);

  // Get the Firebase user ID from the session metadata
  const userId = session.metadata?.userId || session.client_reference_id;
  console.log('Extracted userId:', userId);

  if (!userId) {
    console.error('No userId found in checkout session - will retry');
    console.error('Full session object:', JSON.stringify(session, null, 2));
    throw new Error('Missing userId in checkout session metadata');
  }

  // Get subscription ID from session
  const subscriptionId = session.subscription as string;
  if (!subscriptionId) {
    console.error('No subscription ID in checkout session - will retry');
    throw new Error('Missing subscription ID in checkout session');
  }

  // Retrieve the full subscription details
  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);

  // Get the customer email
  const customer = await stripe.customers.retrieve(subscription.customer as string) as Stripe.Customer;
  const email = customer.email || session.customer_email || '';

  // Handle both API versions - check subscription item first (new), fallback to subscription (old)
  const subscriptionItem = subscription.items.data[0];

  // Try new API structure first (2025-08-27.basil+)
  let periodStart = subscriptionItem?.current_period_start;
  let periodEnd = subscriptionItem?.current_period_end;

  // Fallback to old API structure (pre-2025-08-27)
  if (!periodStart || !periodEnd) {
    // @ts-ignore - These fields exist in older API versions
    periodStart = subscription.current_period_start;
    // @ts-ignore - These fields exist in older API versions
    periodEnd = subscription.current_period_end;
    console.log('Using legacy subscription period fields (pre-2025-08-27 API)');
  } else {
    console.log('Using subscription item period fields (2025-08-27+ API)');
  }

  // Validate we have the required fields from either location
  if (!periodStart || !periodEnd) {
    console.error('Missing billing period fields:', {
      subscriptionId: subscription.id,
      itemPeriod: { start: subscriptionItem?.current_period_start, end: subscriptionItem?.current_period_end },
      subPeriod: { start: (subscription as Stripe.Subscription & {current_period_start?: number, current_period_end?: number}).current_period_start, end: (subscription as Stripe.Subscription & {current_period_start?: number, current_period_end?: number}).current_period_end }
    });
    throw new Error('Stripe webhook missing current_period_start/end');
  }

  console.log('Checkout completed: Setting subscription period from item:', {
    periodStart: new Date(periodStart * 1000).toISOString(),
    periodEnd: new Date(periodEnd * 1000).toISOString(),
  });

  // Create/update subscription document
  const subscriptionData = {
    stripeCustomerId: subscription.customer,
    subscriptionId: subscription.id,
    status: subscription.status,
    tier: 'premium',
    email,
    priceId: subscription.items.data[0].price.id,
    productId: subscription.items.data[0].price.product as string,
    currentPeriodStart: Timestamp.fromDate(new Date(periodStart * 1000)),
    currentPeriodEnd: Timestamp.fromDate(new Date(periodEnd * 1000)),
    cancelAtPeriodEnd: subscription.cancel_at_period_end || false,
    canceledAt: subscription.canceled_at
      ? Timestamp.fromDate(new Date(subscription.canceled_at * 1000))
      : null,
    paymentStatus: 'succeeded',
    lastPaymentFailure: null,
    createdAt: Timestamp.fromDate(new Date(subscription.created * 1000)),
    updatedAt: Timestamp.now(),
  };

  console.log('Subscription data to write:', JSON.stringify(subscriptionData, null, 2));
  console.log('Writing to Firestore path: subscriptions/' + userId);

  // Check if document exists and has essential fields
  try {
    const existingDoc = await adminDb.collection('subscriptions').doc(userId).get();
    console.log('Existing subscription found:', existingDoc.exists);
    if (existingDoc.exists) {
      console.log('Existing data:', JSON.stringify(existingDoc.data(), null, 2));
    }

    const hasCompleteData = existingDoc.exists &&
      existingDoc.data()?.status &&
      existingDoc.data()?.tier &&
      existingDoc.data()?.subscriptionId;

    // If document doesn't exist or is missing essential fields, do a full replace
    // Otherwise, merge to preserve any additional fields
    if (!hasCompleteData) {
      console.log(`Creating/replacing incomplete subscription for user ${userId}`);
      await adminDb.collection('subscriptions').doc(userId).set(subscriptionData);
      console.log('✅ Subscription created/replaced successfully');
    } else {
      console.log(`Updating existing subscription for user ${userId}`);
      await adminDb.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });
      console.log('✅ Subscription updated successfully');
    }

    console.log(`Subscription created from checkout for user ${userId}: ${subscription.status}`);
  } catch (firestoreError) {
    console.error('❌ Firestore write error:', firestoreError);
    throw firestoreError;
  }

  console.log('=== CHECKOUT COMPLETED HANDLER END ===');
}

/**
 * Handle subscription updated/created events
 */
async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  console.log('=== handleSubscriptionUpdated START ===');
  console.log('Subscription ID:', subscription.id);
  console.log('Customer ID:', subscription.customer);
  console.log('Subscription metadata:', subscription.metadata);

  // Get the Firebase user ID from the subscription metadata
  let userId = subscription.metadata?.userId;
  console.log('User ID from metadata:', userId);

  // Get the customer from Stripe (we'll need it for email either way)
  const stripe = getStripeClient();
  const customer = await stripe.customers.retrieve(subscription.customer as string) as Stripe.Customer;
  const email = customer.email || '';
  console.log('Customer email:', email);
  console.log('Customer metadata:', customer.metadata);

  // Fallback: Try to find user by customer email if metadata is missing
  if (!userId && customer.email) {
    console.log('No userId in metadata, attempting email lookup for:', customer.email);

    // Try to find user by email in Firestore
    const usersSnapshot = await adminDb.collection('users')
      .where('email', '==', customer.email)
      .limit(1)
      .get();

    if (!usersSnapshot.empty) {
      userId = usersSnapshot.docs[0].id;
      console.log(`Found user ${userId} by email ${customer.email}`);

      // Update subscription metadata for future webhooks
      try {
        await stripe.subscriptions.update(subscription.id, {
          metadata: { ...subscription.metadata, userId }
        });
        console.log('Updated subscription metadata with userId for future webhooks');
      } catch (metadataError) {
        console.warn('Failed to update subscription metadata:', metadataError);
      }
    }
  }

  if (!userId) {
    console.error('Could not determine userId from metadata or email lookup - will retry');
    throw new Error('Unable to determine user for subscription');
  }

  // Determine tier based on status
  const tier = subscription.status === 'active' || subscription.status === 'trialing'
    ? 'premium'
    : 'free';

  // Handle both API versions - check subscription item first (new), fallback to subscription (old)
  const subscriptionItem = subscription.items.data[0];

  // Try new API structure first (2025-08-27.basil+)
  let periodStart = subscriptionItem?.current_period_start;
  let periodEnd = subscriptionItem?.current_period_end;

  // Fallback to old API structure (pre-2025-08-27)
  if (!periodStart || !periodEnd) {
    // @ts-ignore - These fields exist in older API versions
    periodStart = subscription.current_period_start;
    // @ts-ignore - These fields exist in older API versions
    periodEnd = subscription.current_period_end;
    console.log('Using legacy subscription period fields (pre-2025-08-27 API)');
  } else {
    console.log('Using subscription item period fields (2025-08-27+ API)');
  }

  // Validate we have the required fields from either location
  if (!periodStart || !periodEnd) {
    console.error('Missing billing period fields:', {
      subscriptionId: subscription.id,
      itemPeriod: { start: subscriptionItem?.current_period_start, end: subscriptionItem?.current_period_end },
      subPeriod: { start: (subscription as Stripe.Subscription & {current_period_start?: number, current_period_end?: number}).current_period_start, end: (subscription as Stripe.Subscription & {current_period_start?: number, current_period_end?: number}).current_period_end }
    });
    throw new Error('Stripe webhook missing current_period_start/end');
  }

  console.log('Webhook: Setting subscription period from item:', {
    periodStart: new Date(periodStart * 1000).toISOString(),
    periodEnd: new Date(periodEnd * 1000).toISOString(),
  });

  // Create/update subscription document
  const subscriptionData = {
    stripeCustomerId: subscription.customer,
    subscriptionId: subscription.id,
    status: subscription.status,
    tier,
    email,
    priceId: subscription.items.data[0].price.id,
    productId: subscription.items.data[0].price.product as string,
    currentPeriodStart: Timestamp.fromDate(new Date(periodStart * 1000)),
    currentPeriodEnd: Timestamp.fromDate(new Date(periodEnd * 1000)),
    cancelAtPeriodEnd: subscription.cancel_at_period_end || false,
    canceledAt: subscription.canceled_at
      ? Timestamp.fromDate(new Date(subscription.canceled_at * 1000))
      : null,
    createdAt: Timestamp.fromDate(new Date(subscription.created * 1000)),
    updatedAt: Timestamp.now(),
  };

  console.log('Writing subscription to Firestore for user:', userId);
  console.log('Subscription data:', JSON.stringify(subscriptionData, null, 2));

  // Check if document exists and has essential fields
  const existingDoc = await adminDb.collection('subscriptions').doc(userId).get();
  const hasCompleteData = existingDoc.exists &&
    existingDoc.data()?.status &&
    existingDoc.data()?.tier &&
    existingDoc.data()?.subscriptionId;

  // If document doesn't exist or is missing essential fields, do a full replace
  // Otherwise, merge to preserve any additional fields
  if (!hasCompleteData) {
    console.log(`Creating/replacing incomplete subscription for user ${userId}`);
    await adminDb.collection('subscriptions').doc(userId).set(subscriptionData);
  } else {
    console.log(`Updating existing subscription for user ${userId}`);
    await adminDb.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });
  }

  console.log(`✅ Subscription successfully written to Firestore for user ${userId}: ${subscription.status}`);
  console.log('=== handleSubscriptionUpdated END ===');
}

/**
 * Handle subscription deleted
 */
async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  // Get the Firebase user ID from the subscription metadata
  const userId = subscription.metadata?.userId;
  if (!userId) {
    console.error('No userId found in subscription metadata for deletion - will retry');
    throw new Error('Missing userId in subscription metadata');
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
  if (!subscriptionId) {
    console.error('No subscription ID found in invoice - cannot process payment failure');
    throw new Error('Missing subscription ID in invoice');
  }

  // Get subscription to find userId
  const stripe = getStripeClient();
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const userId = subscription.metadata?.userId;

  if (!userId) {
    console.error('No userId found in subscription metadata for payment failure - will retry');
    throw new Error('Missing userId in subscription metadata');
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
export async function OPTIONS(_request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}