-- Migration: Remove credits_consumed from financial_audit_log
-- Description: Remove credits_consumed event type since consumption is tracked
-- via credit_packs.credits_remaining decrements, not individual audit entries.

-- Delete existing credits_consumed entries (consumption is operational, not financial)
DELETE FROM financial_audit_log WHERE event_type = 'credits_consumed';

-- Drop the old constraint and add a new one without credits_consumed
ALTER TABLE financial_audit_log
DROP CONSTRAINT IF EXISTS financial_audit_log_event_type_check;

ALTER TABLE financial_audit_log
ADD CONSTRAINT financial_audit_log_event_type_check CHECK (event_type IN (
  -- Subscription events
  'subscription_created',
  'subscription_updated',
  'subscription_canceled',
  'subscription_payment_success',
  'subscription_payment_failed',
  -- Credit events (excluding credits_consumed)
  'credits_purchased',
  'credits_expired',
  'credits_revoked_refund',
  'credits_revoked_account_deleted',
  'credits_revoked_subscription_canceled',
  'credits_granted_premium_signup'
));
