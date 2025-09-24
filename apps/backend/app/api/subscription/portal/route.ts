/**
 * Stripe Customer Portal API
 * POST /api/subscription/portal
 */

import { NextRequest, NextResponse } from 'next/server';
import { getStripeClient } from '@/lib/services/stripe-client';
import { verifyIdToken, adminDb } from '@/lib/firebase-admin';
import type Stripe from 'stripe';
import { rateLimiter } from '@/lib/security/rate-limiter';

export async function POST(request: NextRequest) {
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

    // Check rate limit (100 portal sessions per day - reasonable for subscription management)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'subscription-portal',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 } // 24 hours
    );

    if (!isAllowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Maximum 100 portal sessions per day.' },
        { status: 429 }
      );
    }

    // Get user's Stripe customer ID from subscriptions collection
    let subscriptionData: { stripeCustomerId?: string } | null = null;
    try {
      const subscriptionDoc = await adminDb.collection('subscriptions').doc(userId).get();
      if (subscriptionDoc.exists) {
        subscriptionData = subscriptionDoc.data() || null;
      }
    } catch {
      console.log(`No subscription found for user ${userId}`);
    }

    if (!subscriptionData?.stripeCustomerId) {
      return NextResponse.json(
        {
          error: 'No subscription found',
          message: 'Please subscribe first to access the customer portal',
        },
        { status: 404 }
      );
    }

    // Get Stripe client
    const stripe = getStripeClient();

    // Parse optional return URL from request body
    let returnUrl = `${process.env.FRONTEND_URL}/subscription`;
    
    try {
      const body = await request.json();
      if (body.returnUrl) {
        returnUrl = body.returnUrl;
      }
    } catch {
      // Body is optional, use default return URL
    }

    // Create portal session
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: subscriptionData.stripeCustomerId,
      return_url: returnUrl,
      // Configuration options
      configuration: process.env.STRIPE_PORTAL_CONFIG_ID,
    });

    // Return portal URL
    return NextResponse.json({
      url: portalSession.url,
      created: portalSession.created,
    });
  } catch (error) {
    console.error('Portal session creation error:', error);
    
    // Handle Stripe errors
    if (error instanceof Error && 'type' in error) {
      const stripeError = error as Stripe.errors.StripeError;
      return NextResponse.json(
        { 
          error: 'Stripe error',
          code: stripeError.code,
          message: stripeError.message,
        },
        { status: 400 }
      );
    }
    
    return NextResponse.json(
      { error: 'Failed to create portal session' },
      { status: 500 }
    );
  }
}

// Handle CORS preflight requests
export async function OPTIONS(_request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}