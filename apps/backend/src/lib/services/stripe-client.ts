/**
 * Stripe Client Service
 * Implements lazy initialization pattern for Stripe SDK v18
 */

import Stripe from 'stripe';
import { createSubscriptionRepository } from '../../repositories/subscription.repository';
import { createUserRepository } from '../../repositories/user.repository';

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
  userRepo?: import('../../repositories/user.repository').UserRepository,
  subscriptionRepo?: import('../../repositories/subscription.repository').SubscriptionRepository,
  metadata?: Record<string, string>
): Promise<Stripe.Customer> => {
  const stripe = getStripeClient();

  // Use provided repositories or create defaults
  const userRepository = userRepo || createUserRepository();
  const subscriptionRepository = subscriptionRepo || createSubscriptionRepository();

  // Get user from PostgreSQL
  const user = await userRepository.findByFirebaseUid(userId);
  if (!user) {
    throw new Error(`User ${userId} not found`);
  }

  // Check if customer already exists in PostgreSQL
  let existingCustomerId: string | null = null;
  try {
    const subscription = await subscriptionRepository.findByUserId(user.id);
    if (subscription?.stripeCustomerId) {
      existingCustomerId = subscription.stripeCustomerId;
    }
  } catch {
    // No subscription yet, which is fine for new users
    console.log(`No existing subscription for user ${userId}, will create one`);
  }

  // Try to retrieve existing customer from Stripe
  if (existingCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(existingCustomerId);
      if (!customer.deleted) {
        return customer as Stripe.Customer;
      }
    } catch {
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

    // Store customer ID in PostgreSQL
    try {
      await subscriptionRepository.upsert({
        user_id: user.id,
        stripeCustomerId: customer.id,
        email,
      });
      console.log(`Updated subscription for user ${userId} with existing Stripe customer ${customer.id}`);
    } catch (error) {
      console.error('Failed to update customer in PostgreSQL:', error);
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

  // Store customer ID in PostgreSQL
  try {
    await subscriptionRepository.upsert({
      user_id: user.id,
      stripeCustomerId: customer.id,
      email,
      tier: 'free',
      status: 'none',
    });
    console.log(`Created subscription for user ${userId} with Stripe customer ${customer.id}`);
  } catch (error) {
    console.error('Failed to store customer in PostgreSQL:', error);
    // Continue anyway - the customer was created in Stripe
    console.log('Customer was created in Stripe but not stored in PostgreSQL. Continuing...');
  }

  return customer;
};