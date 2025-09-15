/**
 * Subscription Status API
 * GET /api/subscription/status
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyIdToken, adminDb } from '@/lib/firebase-admin';
import { getStripeClient } from '@/lib/services/stripe-client';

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

    // Development bypass for testing premium features
    if (process.env.DEV_BYPASS_SUBSCRIPTION === 'true' && process.env.NODE_ENV !== 'production') {
      console.log(`[DEV] Subscription bypass enabled for user ${decodedToken.uid}`);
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

    // Get user data from Firestore
    const userDoc = await adminDb.collection('users').doc(decodedToken.uid).get();
    const userData = userDoc.data();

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
    
    if (!userData?.subscription || !userData?.stripeCustomerId) {
      return NextResponse.json(defaultResponse);
    }
    
    // Check if subscription is active
    const subscription = userData.subscription;
    const isActive = ['active', 'trialing'].includes(subscription.status);
    
    // Optionally verify with Stripe for real-time status
    if (subscription.subscriptionId && isActive) {
      try {
        const stripe = getStripeClient();
        const stripeSubscription = await stripe.subscriptions.retrieve(
          subscription.subscriptionId
        );
        
        // Update local status if different
        if (stripeSubscription.status !== subscription.status) {
          await userDoc.ref.update({
            'subscription.status': stripeSubscription.status,
            'subscription.updatedAt': new Date(),
          });
          subscription.status = stripeSubscription.status;
        }
      } catch (error) {
        console.error('Error fetching Stripe subscription:', error);
        // Continue with cached data
      }
    }
    
    // Prepare response
    const response = {
      tier: isActive ? 'premium' : 'free',
      status: subscription.status,
      subscriptionId: subscription.subscriptionId,
      currentPeriodEnd: subscription.currentPeriodEnd?.toDate?.() || null,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd || false,
      features: {
        aiAssistant: isActive,
        advancedCharts: isActive,
        dataExport: isActive,
        priceIntelligence: isActive,
        unlimitedBudgets: isActive,
        receiptScanning: isActive,
      },
      billing: isActive ? {
        nextBillingDate: subscription.currentPeriodEnd?.toDate?.() || null,
        priceId: subscription.priceId,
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