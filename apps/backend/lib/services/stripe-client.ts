/**
 * Stripe Client Service
 * Implements lazy initialization pattern for Stripe SDK v18
 */

import Stripe from 'stripe';
import { adminDb, Timestamp } from '@/lib/firebase-admin';

let _stripe: Stripe | null = null;

/**
 * Get Stripe client instance with lazy initialization
 * Following Stripe SDK v18 best practices
 */
export const getStripeClient = (): Stripe => {
  if (!_stripe) {
    const secretKey = process.env.STRIPE_SECRET_KEY;

    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not configured in environment variables');
    }

    if (secretKey === 'sk_test_YOUR_TEST_SECRET_KEY') {
      throw new Error('STRIPE_SECRET_KEY is still using placeholder value. Please add your actual Stripe test secret key to .env.local');
    }

    // Initialize with latest API version
    _stripe = new Stripe(secretKey, {
      apiVersion: '2025-08-27.basil',
      typescript: true,
    });
  }

  return _stripe;
};

/**
 * Verify webhook signature
 */
export const verifyWebhookSignature = (
  payload: string | Buffer,
  signature: string,
  webhookSecret: string
): Stripe.Event => {
  const stripe = getStripeClient();
  return stripe.webhooks.constructEvent(payload, signature, webhookSecret);
};

/**
 * Create or retrieve a Stripe customer
 */
export const getOrCreateCustomer = async (
  userId: string,
  email: string,
  metadata?: Record<string, string>
): Promise<Stripe.Customer> => {
  const stripe = getStripeClient();

  // Check if customer already exists in Firestore
  let existingCustomerId: string | null = null;
  try {
    const subscriptionDoc = await adminDb.collection('subscriptions').doc(userId).get();
    if (subscriptionDoc.exists) {
      const data = subscriptionDoc.data();
      existingCustomerId = data?.stripeCustomerId || null;
    }
  } catch (error) {
    // Document doesn't exist yet, which is fine for new users
    console.log(`No existing subscription document for user ${userId}, will create one`);
  }

  // Try to retrieve existing customer from Stripe
  if (existingCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(existingCustomerId);
      if (!customer.deleted) {
        return customer as Stripe.Customer;
      }
    } catch (error) {
      console.log('Customer not found in Stripe, creating new one');
    }
  }

  // Search for existing customer by email
  const existingCustomers = await stripe.customers.list({
    email,
    limit: 1,
  });

  if (existingCustomers.data.length > 0) {
    const customer = existingCustomers.data[0];

    // Store customer ID in Firestore
    try {
      await adminDb.collection('subscriptions').doc(userId).set({
        stripeCustomerId: customer.id,
        email,
        updatedAt: Timestamp.now(),
      }, { merge: true });
      console.log(`Updated subscription document for user ${userId} with existing Stripe customer ${customer.id}`);
    } catch (firestoreError) {
      console.error('Failed to update customer in Firestore:', firestoreError);
      // Continue anyway - the customer exists in Stripe
    }

    return customer;
  }

  // Create new customer
  const customer = await stripe.customers.create({
    email,
    metadata: {
      userId,
      ...metadata,
    },
  });

  // Store customer ID in Firestore
  try {
    await adminDb.collection('subscriptions').doc(userId).set({
      stripeCustomerId: customer.id,
      email,
      tier: 'free',
      status: 'none',
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    }, { merge: true });
    console.log(`Created subscription document for user ${userId} with Stripe customer ${customer.id}`);
  } catch (firestoreError) {
    console.error('Failed to store customer in Firestore:', firestoreError);
    // Continue anyway - the customer was created in Stripe
    console.log('Customer was created in Stripe but not stored in Firestore. Continuing...');
  }

  return customer;
};