/**
 * Stripe Checkout Session API
 * POST /api/subscription/checkout
 */

import { NextRequest, NextResponse } from 'next/server';
import { getStripeClient, getOrCreateCustomer } from '@/lib/services/stripe-client';
import { verifyIdToken } from '@/lib/firebase-admin';
import { z } from 'zod';
import type Stripe from 'stripe';

// Request validation schema
const CheckoutRequestSchema = z.object({
  priceId: z.string().min(1),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});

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

    // Parse and validate request body
    const body = await request.json();
    const validatedData = CheckoutRequestSchema.parse(body);

    // Get Stripe client
    const stripe = getStripeClient();

    // Get or create Stripe customer
    const customer = await getOrCreateCustomer(
      decodedToken.uid,
      decodedToken.email || '',
      {
        firebaseUid: decodedToken.uid,
      }
    );

    // Define URLs with fallbacks
    const baseUrl = process.env.FRONTEND_URL || 'http://localhost:4000';
    const successUrl = validatedData.successUrl || `${baseUrl}/subscription?success=true&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = validatedData.cancelUrl || `${baseUrl}/subscription?canceled=true`;

    // Create checkout session with latest Stripe SDK patterns
    const session = await stripe.checkout.sessions.create({
      customer: customer.id,
      payment_method_types: ['card'],
      line_items: [
        {
          price: validatedData.priceId,
          quantity: 1,
        },
      ],
      mode: 'subscription',
      success_url: successUrl,
      cancel_url: cancelUrl,
      // Allow promotion codes
      allow_promotion_codes: true,
      // Collect tax automatically if configured
      automatic_tax: {
        enabled: false, // Set to true if tax is configured
      },
      // Customer update options
      customer_update: {
        address: 'auto',
        name: 'auto',
      },
      // Session metadata
      metadata: {
        userId: decodedToken.uid,
        email: decodedToken.email || '',
        timestamp: new Date().toISOString(),
      },
      // Subscription data
      subscription_data: {
        metadata: {
          userId: decodedToken.uid,
        },
        // Trial period (optional)
        // trial_period_days: 7,
      },
      // Billing address collection
      billing_address_collection: 'auto',
      // Phone number collection
      phone_number_collection: {
        enabled: false,
      },
    });

    // Return checkout URL and session ID
    return NextResponse.json({
      url: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    console.error('Checkout session creation error:', error);
    
    // Handle validation errors
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid request data', details: error.issues },
        { status: 400 }
      );
    }
    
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
      { error: 'Failed to create checkout session' },
      { status: 500 }
    );
  }
}

// Handle CORS preflight requests
export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}