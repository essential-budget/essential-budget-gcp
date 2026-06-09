-- Migration 065: Allow `credits_granted_promotion` in financial_audit_log
--
-- Context
-- -------
-- Manual/admin credit grants (goodwill, support gestures, marketing) create a
-- credit pack with source = 'promotion'. The matching financial-audit entry
-- needs its own event_type so these grants are distinguishable from real
-- purchases (`credits_purchased`) in revenue reporting and audits.
--
-- `credits_granted_promotion` was added to the TypeScript union
-- (FinancialEventType in apps/backend/src/repositories/financial-audit.repository.ts)
-- and is emitted by creditsService.grantPromotionalCredits. Without extending
-- the CHECK constraint at the database boundary, every grant would roll back
-- its enclosing transaction on a 23514 check_violation (the same failure mode
-- that migration 061 fixed for refund events).
--
-- Fix
-- ---
-- Drop and recreate financial_audit_log_event_type_check with
-- `credits_granted_promotion` added. The list mirrors migration 061 plus the
-- new value, and stays in sync with every event_type literal emitted from
-- credits.service.ts.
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
      'credits_refunded_technical_failure',
      -- Manual/admin grant of promotional credits (source = 'promotion').
      -- Emitted by creditsService.grantPromotionalCredits.
      'credits_granted_promotion'
    ));
END $$;
