/**
 * Stripe Client Service
 * Implements lazy initialization pattern for Stripe SDK v18
 */

import Stripe from 'stripe';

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
  
  // Search for existing customer
  const existingCustomers = await stripe.customers.list({
    email,
    limit: 1,
  });
  
  if (existingCustomers.data.length > 0) {
    return existingCustomers.data[0];
  }
  
  // Create new customer
  return await stripe.customers.create({
    email,
    metadata: {
      userId,
      ...metadata,
    },
  });
};