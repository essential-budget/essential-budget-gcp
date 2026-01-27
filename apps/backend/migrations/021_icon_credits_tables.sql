-- Migration: Icon Generation Credits Tables
-- Description: Tables for pay-as-you-go icon generation credits system

-- ============================================================================
-- 1. CREDIT PACKS TABLE
-- ============================================================================
-- Tracks each credit pack purchase with independent 90-day expiration.
-- Uses FIFO consumption (oldest pack first).
--
-- SECURITY NOTES:
-- - All queries MUST include user_id in WHERE clause (RLS pattern)
-- - Consumption uses SELECT FOR UPDATE to prevent race conditions
-- - Transaction ID is unique to prevent duplicate webhook processing

CREATE TABLE credit_packs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Pack details
  credits_purchased INT NOT NULL CHECK (credits_purchased > 0),
  credits_remaining INT NOT NULL CHECK (credits_remaining >= 0),

  -- Pricing
  price_id TEXT NOT NULL,                    -- Paddle price ID (pri_...)
  amount_paid DECIMAL(10, 2) NOT NULL,       -- Amount in USD
  currency TEXT NOT NULL DEFAULT 'USD',

  -- Transaction reference
  transaction_id TEXT NOT NULL UNIQUE,       -- Paddle transaction ID (txn_...)

  -- Source: how the pack was acquired
  source TEXT NOT NULL CHECK (source IN (
    'purchase',              -- Normal Paddle purchase
    'premium_signup_bonus',  -- 100 free credits for new premium subscribers
    'promotion',             -- Marketing promotion
    'refund_adjustment'      -- Adjustment after partial refund
  )),

  -- User email snapshot (for audit trail when user is deleted or for refund processing)
  user_email TEXT NOT NULL,

  -- Lifecycle timestamps
  purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,           -- 90 days from purchase
  revoked_at TIMESTAMPTZ,                    -- Set if refunded/canceled/deleted
  revoke_reason TEXT,                        -- 'refund', 'subscription_canceled', 'account_deleted', 'expired'

  -- Standard timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Ensure remaining never exceeds purchased
  CONSTRAINT credits_remaining_lte_purchased CHECK (credits_remaining <= credits_purchased)
);

-- Indexes for credit_packs
CREATE INDEX idx_credit_packs_user_id ON credit_packs(user_id);

-- Active packs query optimization (most common query)
CREATE INDEX idx_credit_packs_user_active ON credit_packs(user_id, expires_at)
  WHERE revoked_at IS NULL AND credits_remaining > 0;

-- Transaction lookup (webhook idempotency)
CREATE INDEX idx_credit_packs_transaction_id ON credit_packs(transaction_id);

-- Expiration job optimization
CREATE INDEX idx_credit_packs_expiring ON credit_packs(expires_at)
  WHERE revoked_at IS NULL AND credits_remaining > 0;

-- Permissions
ALTER TABLE credit_packs OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON credit_packs TO db_app;

-- ============================================================================
-- 2. FINANCIAL AUDIT LOG TABLE
-- ============================================================================
-- Immutable audit trail for all financial transactions.
-- CRITICAL: Never deleted, even when user deletes account.
-- Note: user_id has NO foreign key constraint to preserve after account deletion.

CREATE TABLE financial_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- User reference (preserved even after account deletion)
  user_id UUID NOT NULL,                     -- NO FK constraint - must persist
  user_email TEXT NOT NULL,                  -- Snapshot at time of transaction

  -- Event classification
  event_type TEXT NOT NULL CHECK (event_type IN (
    -- Subscription events
    'subscription_created',
    'subscription_updated',
    'subscription_canceled',
    'subscription_payment_success',
    'subscription_payment_failed',
    -- Credit events
    'credits_purchased',
    'credits_consumed',
    'credits_expired',
    'credits_revoked_refund',
    'credits_revoked_account_deleted',
    'credits_revoked_subscription_canceled',
    'credits_granted_premium_signup'
  )),

  -- Financial details (NULL for non-monetary events like consumption)
  amount DECIMAL(10, 2),
  currency TEXT,

  -- External references
  paddle_transaction_id TEXT,                -- For Paddle purchase/refund events
  paddle_subscription_id TEXT,               -- For subscription events
  credit_pack_id UUID,                       -- For credit-related events

  -- Full event payload for debugging/auditing
  event_data JSONB NOT NULL DEFAULT '{}',

  -- Request context
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address INET,
  user_agent TEXT
);

-- Indexes for financial_audit_log
CREATE INDEX idx_financial_audit_user_id ON financial_audit_log(user_id);
CREATE INDEX idx_financial_audit_event_type ON financial_audit_log(event_type);
CREATE INDEX idx_financial_audit_created_at ON financial_audit_log(created_at);
CREATE INDEX idx_financial_audit_paddle_txn ON financial_audit_log(paddle_transaction_id)
  WHERE paddle_transaction_id IS NOT NULL;

-- Permissions: SELECT and INSERT only - NO UPDATE, NO DELETE (append-only)
ALTER TABLE financial_audit_log OWNER TO db_owner;
GRANT SELECT, INSERT ON financial_audit_log TO db_app;

-- ============================================================================
-- 3. PURCHASE BLOCKLIST TABLE
-- ============================================================================
-- Tracks users blocked from future purchases (e.g., after refund abuse).

CREATE TABLE purchase_blocklist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  blocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_by TEXT NOT NULL DEFAULT 'system', -- 'system' or admin user ID
  notes TEXT,

  UNIQUE(user_id)
);

-- Permissions (UPDATE needed for ON CONFLICT DO UPDATE in block method)
ALTER TABLE purchase_blocklist OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON purchase_blocklist TO db_app;

-- ============================================================================
-- 4. USER CREDIT BALANCE VIEW
-- ============================================================================
-- Convenience view for querying user's total available credits.
-- Returns aggregated balance across all active (non-expired, non-revoked) packs.

CREATE OR REPLACE VIEW v_user_credit_balance AS
SELECT
  user_id,
  COALESCE(SUM(credits_remaining), 0)::INT AS total_credits,
  COUNT(*) FILTER (WHERE credits_remaining > 0)::INT AS active_packs,
  MIN(expires_at) FILTER (WHERE credits_remaining > 0) AS next_expiration
FROM credit_packs
WHERE revoked_at IS NULL
  AND expires_at > NOW()
GROUP BY user_id;

-- ============================================================================
-- 5. UPDATE USERS TABLE
-- ============================================================================
-- Track whether user has received the one-time premium signup bonus.

ALTER TABLE users
ADD COLUMN IF NOT EXISTS received_signup_credits BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================================
-- 6. UPDATED_AT TRIGGER FOR CREDIT_PACKS
-- ============================================================================
-- Automatically update updated_at timestamp on row changes.

CREATE OR REPLACE FUNCTION fn_update_credit_packs_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_credit_packs_updated_at
  BEFORE UPDATE ON credit_packs
  FOR EACH ROW
  EXECUTE FUNCTION fn_update_credit_packs_updated_at();
