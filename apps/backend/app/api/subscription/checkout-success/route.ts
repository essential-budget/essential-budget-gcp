/**
 * Checkout Success Handler - Fallback for webhook failures
 * POST /api/subscription/checkout-success
 *
 * IMPORTANT: This code uses Stripe API version 2025-08-27.basil
 * In this API version, subscription.current_period_start/end are DEPRECATED.
 * Billing periods are now stored on subscription.items.data[0].current_period_start/end
 * DO NOT change this back to the old structure.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyIdToken } from '@/lib/firebase-admin';
import { adminDb, Timestamp } from '@/lib/firebase-admin';
import { getStripeClient } from '@/lib/services/stripe-client';
import type Stripe from 'stripe';
import { rateLimiter } from '@/lib/security/rate-limiter';

export async function POST(request: NextRequest) {
  try {
    // Get auth token
    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Verify the user
    const token = authHeader.replace('Bearer ', '');
    const decodedToken = await verifyIdToken(token);
    if (!decodedToken) {
      return NextResponse.json(
        { error: 'Invalid token' },
        { status: 401 }
      );
    }

    const userId = decodedToken.uid;
    const email = decodedToken.email || '';

    // Check rate limit (100 per day - reasonable for checkout success fallback)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'subscription-checkout-success',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 checkout success calls per day.' },
        { status: 429 }
      );
    }

    // Get the session ID from the request
    const { sessionId } = await request.json();
    if (!sessionId) {
      return NextResponse.json(
        { error: 'Session ID required' },
        { status: 400 }
      );
    }

    const stripe = getStripeClient();

    // Retrieve the checkout session
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription', 'customer']
    });

    if (session.payment_status !== 'paid') {
      return NextResponse.json(
        { error: 'Payment not completed' },
        { status: 400 }
      );
    }

    // Get subscription details
    const subscription = session.subscription as Stripe.Subscription;
    const customer = session.customer as Stripe.Customer;

    if (!subscription || !customer) {
      return NextResponse.json(
        { error: 'Invalid session data' },
        { status: 400 }
      );
    }

    // Check if subscription already exists
    const existingDoc = await adminDb.collection('subscriptions').doc(userId).get();
    if (existingDoc.exists) {
      const existingData = existingDoc.data();
      // If subscription is already active, don't overwrite
      if (existingData?.status === 'active' && existingData?.subscriptionId === subscription.id) {
        console.log(`Subscription already exists for user ${userId}`);
        return NextResponse.json({
          success: true,
          message: 'Subscription already active'
        });
      }
    }

    // Create/update subscription document
    const subscriptionData = {
      stripeCustomerId: customer.id,
      subscriptionId: subscription.id,
      status: subscription.status,
      tier: subscription.status === 'active' ? 'premium' : 'free',
      email: customer.email || email,
      priceId: subscription.items.data[0].price.id,
      productId: subscription.items.data[0].price.product as string,
      /**
       * CRITICAL: Stripe API Version 2025-08-27.basil Object Model
       *
       * DO NOT use subscription.current_period_start/end - DEPRECATED in API 2025-08-27.basil
       *
       * Billing periods are now on subscription items:
       * - CORRECT: subscription.items.data[0].current_period_start/end
       * - WRONG:   subscription.current_period_start/end (DEPRECATED)
       *
       * Reference: https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end
       */
      currentPeriodStart: (() => {
        const periodStart = subscription.items.data[0].current_period_start;
        if (!periodStart) {
          throw new Error('Stripe API missing current_period_start on subscription item');
        }
        return Timestamp.fromDate(new Date(periodStart * 1000));
      })(),
      currentPeriodEnd: (() => {
        const periodEnd = subscription.items.data[0].current_period_end;
        if (!periodEnd) {
          throw new Error('Stripe API missing current_period_end on subscription item');
        }
        return Timestamp.fromDate(new Date(periodEnd * 1000));
      })(),
      cancelAtPeriodEnd: subscription.cancel_at_period_end || false,
      canceledAt: subscription.canceled_at
        ? Timestamp.fromDate(new Date(subscription.canceled_at * 1000))
        : null,
      paymentStatus: 'succeeded',
      lastPaymentFailure: null,
      createdAt: Timestamp.fromDate(new Date(subscription.created * 1000)),
      updatedAt: Timestamp.now(),
    };

    await adminDb.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });

    console.log(`Subscription created via checkout success for user ${userId}: ${subscription.status}`);

    return NextResponse.json({
      success: true,
      subscription: {
        id: subscription.id,
        status: subscription.status,
        tier: subscriptionData.tier
      }
    });
  } catch (error) {
    console.error('Checkout success handler error:', error);
    return NextResponse.json(
      { error: 'Failed to process checkout success' },
      { status: 500 }
    );
  }
}

// Handle CORS preflight requests
// OPTIONS is handled by middleware, no need for a separate handler