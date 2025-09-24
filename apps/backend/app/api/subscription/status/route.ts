/**
 * Subscription Status API
 * GET /api/subscription/status
 *
 * IMPORTANT: This code uses Stripe API version 2025-08-27.basil
 * In this API version, subscription.current_period_start/end are DEPRECATED.
 * Billing periods are now stored on subscription.items.data[0].current_period_start/end
 * DO NOT change this back to the old structure.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyIdToken, adminDb, Timestamp } from '@/lib/firebase-admin';
import { getStripeClient } from '@/lib/services/stripe-client';
import { rateLimiter } from '@/lib/security/rate-limiter';

export async function GET(request: NextRequest) {
  try {
    // Verify authentication
    const authHeader = request.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        { error: 'Missing or invalid authorization header' },
        { status: 401 }
      );
    }

    const token = authHeader.replace('Bearer ', '');
    const decodedToken = await verifyIdToken(token);

    if (!decodedToken) {
      return NextResponse.json(
        { error: 'Invalid authentication token' },
        { status: 401 }
      );
    }

    const userId = decodedToken.uid;

    // Check rate limit (100 status checks per day - reasonable for subscription monitoring)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'subscription-status',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 status checks per day.' },
        { status: 429 }
      );
    }

    // Development bypass for testing premium features
    if (process.env.DEV_BYPASS_SUBSCRIPTION === 'true' && process.env.NODE_ENV !== 'production') {
      console.log(`[DEV] Subscription bypass enabled for user ${userId}`);
      return NextResponse.json({
        tier: 'premium',
        status: 'active',
        features: {
          aiAssistant: true,
          advancedCharts: true,
          dataExport: true,
          priceIntelligence: true,
          unlimitedBudgets: true,
          receiptScanning: true,
        },
        billing: {
          nextBillingDate: null,
          priceId: 'dev_bypass',
        },
      });
    }

    // Get subscription data from the subscriptions collection
    let subscriptionData: {
      stripeCustomerId?: string;
      subscriptionId?: string;
      status?: string;
      tier?: string;
      email?: string;
      priceId?: string;
      productId?: string;
      currentPeriodStart?: Timestamp;
      currentPeriodEnd?: Timestamp;
      cancelAtPeriodEnd?: boolean;
      canceledAt?: Timestamp | null;
      paymentStatus?: string;
      lastPaymentFailure?: string | null;
      createdAt?: Timestamp;
      updatedAt?: Timestamp;
    } | null = null;
    try {
      const subscriptionDoc = await adminDb.collection('subscriptions').doc(userId).get();
      if (subscriptionDoc.exists) {
        subscriptionData = subscriptionDoc.data() || null;
      }
    } catch {
      console.log(`No subscription found for user ${userId}`);
    }

    // If no subscription in Firestore, check Stripe directly
    if (!subscriptionData) {
      try {
        const stripe = getStripeClient();

        // Search for customer by email
        const customers = await stripe.customers.list({
          email: decodedToken.email,
          limit: 1,
        });

        if (customers.data.length > 0) {
          const customer = customers.data[0];

          // Get active subscriptions for this customer with expanded fields
          const subscriptions = await stripe.subscriptions.list({
            customer: customer.id,
            status: 'active',
            limit: 1,
            expand: ['data.latest_invoice'],
          });

          if (subscriptions.data.length > 0) {
            const subscription = subscriptions.data[0];
            console.log(`Found active Stripe subscription for user ${userId}, creating in Firestore`);

            /**
             * CRITICAL: Stripe API Version 2025-08-27.basil Object Model
             *
             * As of API version 2025-08-27.basil (specifically after 2025-03-31):
             * - subscription.current_period_start is DEPRECATED
             * - subscription.current_period_end is DEPRECATED
             *
             * The billing period fields have been moved to subscription items:
             * - NEW LOCATION: subscription.items.data[0].current_period_start
             * - NEW LOCATION: subscription.items.data[0].current_period_end
             *
             * DO NOT change this back to subscription.current_period_start/end
             * as those fields no longer exist in this API version.
             *
             * Reference: https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end
             */
            console.log('Stripe API version 2025-08-27.basil - checking subscription items for billing period');

            // Get billing period from subscription items (new location in API version 2025-08-27.basil)
            const subscriptionItem = subscription.items.data[0];
            if (!subscriptionItem) {
              throw new Error('No subscription items found');
            }

            // Log subscription item structure for debugging
            console.log('Subscription item keys:', Object.keys(subscriptionItem));
            console.log('Subscription item has current_period_start:', 'current_period_start' in subscriptionItem);
            console.log('Subscription item has current_period_end:', 'current_period_end' in subscriptionItem);

            // In API version 2025-08-27.basil, billing periods are on subscription items
            // DO NOT change to subscription.current_period_start - that field is DEPRECATED
            const periodStart = subscriptionItem.current_period_start;
            const periodEnd = subscriptionItem.current_period_end;

            // These fields are required in the Stripe API response
            if (!periodStart || !periodEnd) {
              console.error('Missing required billing period fields on subscription item');
              console.error('Subscription item data:', JSON.stringify(subscriptionItem, null, 2));
              throw new Error('Stripe API did not return current_period_start/end on subscription item');
            }

            console.log('Found billing period:', {
              periodStart: new Date(periodStart * 1000).toISOString(),
              periodEnd: new Date(periodEnd * 1000).toISOString()
            });

            if (!subscription.created) {
              console.error('Missing created field from Stripe subscription');
              throw new Error('Stripe subscription missing created field');
            }

            subscriptionData = {
              stripeCustomerId: customer.id,
              subscriptionId: subscription.id,
              status: subscription.status,
              tier: 'premium',
              email: customer.email || decodedToken.email,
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

            // Try to save to Firestore for future use (cache for performance)
            try {
              await adminDb.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });
              console.log('Successfully cached subscription in Firestore');
            } catch (firestoreError) {
              // Log the error but don't fail - we have the data from Stripe
              console.warn('Could not cache subscription in Firestore (will query Stripe each time):', firestoreError);
              // Continue with the subscription data from Stripe
            }
          }
        }
      } catch (stripeError) {
        console.error('Error checking Stripe for subscription:', stripeError);
        // Continue with no subscription data
      }
    }

    // Default free tier response
    const defaultResponse = {
      tier: 'free',
      status: 'none',
      features: {
        aiAssistant: false,
        advancedCharts: false,
        dataExport: false,
        priceIntelligence: false,
        unlimitedBudgets: false,
        receiptScanning: false,
      },
    };

    if (!subscriptionData || !subscriptionData.stripeCustomerId) {
      return NextResponse.json(defaultResponse);
    }

    // Check if subscription is active
    const isActive = subscriptionData.status && ['active', 'trialing'].includes(subscriptionData.status);

    // Optionally verify with Stripe for real-time status
    if (subscriptionData.subscriptionId && isActive) {
      try {
        const stripe = getStripeClient();
        const stripeSubscription = await stripe.subscriptions.retrieve(
          subscriptionData.subscriptionId
        );

        // Update local status if different
        if (stripeSubscription.status !== subscriptionData.status) {
          await adminDb.collection('subscriptions').doc(userId).update({
            status: stripeSubscription.status,
            updatedAt: new Date(),
          });
          subscriptionData.status = stripeSubscription.status;
        }
      } catch (error) {
        console.error('Error fetching Stripe subscription:', error);
        // Continue with cached data
      }
    }
    
    // Prepare response
    const response = {
      tier: isActive ? 'premium' : 'free',
      status: subscriptionData.status,
      subscriptionId: subscriptionData.subscriptionId,
      currentPeriodEnd: subscriptionData.currentPeriodEnd?.toDate?.() || null,
      cancelAtPeriodEnd: subscriptionData.cancelAtPeriodEnd || false,
      features: {
        aiAssistant: isActive,
        advancedCharts: isActive,
        dataExport: isActive,
        priceIntelligence: isActive,
        unlimitedBudgets: isActive,
        receiptScanning: isActive,
      },
      billing: isActive ? {
        nextBillingDate: subscriptionData.currentPeriodEnd?.toDate?.() || null,
        priceId: subscriptionData.priceId,
      } : null,
    };
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Subscription status error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch subscription status' },
      { status: 500 }
    );
  }
}

// Handle CORS preflight requests
export async function OPTIONS(_request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}