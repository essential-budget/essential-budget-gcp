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
      throw new Error('STRIPE_SECRET_KEY is not configured');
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
  const subscriptionDoc = await adminDb.collection('subscriptions').doc(userId).get();
  if (subscriptionDoc.exists) {
    const data = subscriptionDoc.data();
    if (data?.stripeCustomerId) {
      // Retrieve existing customer from Stripe
      try {
        const customer = await stripe.customers.retrieve(data.stripeCustomerId);
        if (!customer.deleted) {
          return customer as Stripe.Customer;
        }
      } catch (error) {
        console.log('Customer not found in Stripe, creating new one');
      }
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
    await adminDb.collection('subscriptions').doc(userId).set({
      stripeCustomerId: customer.id,
      email,
      updatedAt: Timestamp.now(),
    }, { merge: true });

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
  await adminDb.collection('subscriptions').doc(userId).set({
    stripeCustomerId: customer.id,
    email,
    tier: 'free',
    status: 'none',
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  }, { merge: true });

  return customer;
};