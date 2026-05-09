-- Migration 061: Extend financial_audit_log_event_type_check to allow refund events
--
-- Problem
-- -------
-- `creditsService.refundCredits` (apps/backend/src/services/credits.service.ts)
-- writes a `credits_refunded_technical_failure` event into financial_audit_log
-- when a technical failure causes the system to return credits to the user.
-- The event type was added to the TypeScript union (FinancialEventType in
-- apps/backend/src/repositories/financial-audit.repository.ts) when the
-- icon-generation refund path landed, but the matching CHECK constraint at
-- the database boundary (last updated in migration 024) was never extended.
--
-- The runtime symptom: every refund call rolls back its enclosing transaction
-- because the audit-log INSERT raises 23514 (check_violation). The credit
-- pack creation in the same transaction is undone, the user is not refunded,
-- and the route swallows the thrown error (logs only). The frontend is told
-- `creditRefunded: true` while the backend has actually committed nothing.
--
-- Fix
-- ---
-- Drop and recreate financial_audit_log_event_type_check with
-- `credits_refunded_technical_failure` added to the allowed set. The list now
-- matches every event_type literal emitted from credits.service.ts.
--
-- Idempotent: drops by name if present, then recreates.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financial_audit_log_event_type_check'
  ) THEN
    ALTER TABLE financial_audit_log DROP CONSTRAINT financial_audit_log_event_type_check;
  END IF;

  ALTER TABLE financial_audit_log ADD CONSTRAINT financial_audit_log_event_type_check
    CHECK (event_type IN (
      -- Subscription events
      'subscription_created',
      'subscription_updated',
      'subscription_canceled',
      'subscription_payment_success',
      'subscription_payment_failed',
      -- Credit events
      'credits_purchased',
      'credits_expired',
      'credits_revoked_refund',
      'credits_revoked_account_deleted',
      'credits_revoked_subscription_canceled',
      'credits_granted_premium_signup',
      -- Refund of consumed credits after a technical generation failure.
      -- Emitted by creditsService.refundCredits; the runtime helper has been
      -- in place since the icon-generation rework but the constraint was not
      -- updated alongside it. See migration 061 commit message for context.
      'credits_refunded_technical_failure'
    ));
END $$;
