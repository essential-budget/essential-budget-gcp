-- Migration: Remove Stripe, use source-agnostic column names
-- Since the app hasn't launched, we have no Stripe users to migrate
-- Column names are now source-agnostic to support paddle, google_play, and app_store

-- Rename Stripe-specific columns to source-agnostic names
ALTER TABLE subscriptions
  RENAME COLUMN stripe_customer_id TO customer_id;

ALTER TABLE subscriptions
  RENAME COLUMN stripe_subscription_id TO subscription_id;

-- Add transaction_id column (useful for tracking initial purchase across all sources)
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS transaction_id TEXT;

-- Update source CHECK constraint to remove Stripe and add Paddle
ALTER TABLE subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_source_check;

ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_source_check
  CHECK (source IN ('google_play', 'app_store', 'paddle'));

-- Drop old Stripe-specific indexes
DROP INDEX IF EXISTS idx_subscriptions_stripe_customer_id;

-- Create new source-agnostic indexes
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer_id
  ON subscriptions(customer_id) WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_subscription_id
  ON subscriptions(subscription_id) WHERE subscription_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_subscriptions_transaction_id
  ON subscriptions(transaction_id) WHERE transaction_id IS NOT NULL;
