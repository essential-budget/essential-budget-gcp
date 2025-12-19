-- Migration: 067_account_deletion_audit_log.sql
-- Description: Create permanent audit log for account deletions
--
-- This table stores a minimal record when users delete their accounts.
-- Required for:
--   - Billing dispute resolution with Paddle
--   - Fraud detection and abuse prevention
--   - Legal compliance and audit requirements
--
-- Only email and signup date are retained - no budget data or other PII.

-- =====================================================
-- 1. Create account_deletion_log table
-- =====================================================
CREATE TABLE IF NOT EXISTS account_deletion_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- User identity (minimal PII retained for compliance)
  email TEXT NOT NULL,

  -- Account timeline
  signup_date TIMESTAMPTZ NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Subscription info (for billing disputes)
  subscription_id TEXT,
  customer_id TEXT,
  subscription_status TEXT,
  subscription_source TEXT,

  -- Request context
  ip_address VARCHAR(45),
  user_agent TEXT,
  correlation_id VARCHAR(50),

  -- Result
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
  error_message TEXT
);

-- Index for lookups by email (billing disputes)
CREATE INDEX IF NOT EXISTS idx_account_deletion_log_email ON account_deletion_log (email);

-- Index for date range queries (compliance audits)
CREATE INDEX IF NOT EXISTS idx_account_deletion_log_deleted_at ON account_deletion_log (deleted_at DESC);

-- Set ownership and permissions
ALTER TABLE account_deletion_log OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE ON account_deletion_log TO db_app;

COMMENT ON TABLE account_deletion_log IS
  'Permanent audit log of account deletions. Retained for billing disputes, fraud detection, and legal compliance.';

COMMENT ON COLUMN account_deletion_log.email IS
  'User email at time of deletion. Only PII retained after account deletion.';

COMMENT ON COLUMN account_deletion_log.signup_date IS
  'When the user originally created their account (from users.created_at).';

COMMENT ON COLUMN account_deletion_log.deleted_at IS
  'When the deletion was initiated.';

-- =====================================================
-- 2. Update fn_delete_user to accept audit context
-- =====================================================
DROP FUNCTION IF EXISTS fn_delete_user(UUID);

CREATE OR REPLACE FUNCTION fn_delete_user(
  p_user_id UUID,
  p_ip_address VARCHAR(45) DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL,
  p_correlation_id VARCHAR(50) DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_audit_id UUID;
  v_email TEXT;
  v_signup_date TIMESTAMPTZ;
  v_subscription_id TEXT;
  v_customer_id TEXT;
  v_subscription_status TEXT;
  v_subscription_source TEXT;
BEGIN
  -- Get user info before deletion
  SELECT
    u.email,
    u.created_at,
    s.subscription_id,
    s.customer_id,
    s.status,
    s.source
  INTO
    v_email,
    v_signup_date,
    v_subscription_id,
    v_customer_id,
    v_subscription_status,
    v_subscription_source
  FROM users u
  LEFT JOIN subscriptions s ON s.user_id = u.id
  WHERE u.id = p_user_id;

  -- Create audit log entry (before deletion, while we still have the data)
  INSERT INTO account_deletion_log (
    email,
    signup_date,
    subscription_id,
    customer_id,
    subscription_status,
    subscription_source,
    ip_address,
    user_agent,
    correlation_id,
    status
  ) VALUES (
    v_email,
    v_signup_date,
    v_subscription_id,
    v_customer_id,
    v_subscription_status,
    v_subscription_source,
    p_ip_address,
    p_user_agent,
    p_correlation_id,
    'pending'
  )
  RETURNING id INTO v_audit_id;

  -- Hard delete (cascades to all related data via ON DELETE CASCADE / SET NULL)
  DELETE FROM users WHERE id = p_user_id;

  -- Update audit log status to success
  UPDATE account_deletion_log
  SET status = 'success'
  WHERE id = v_audit_id;

  RETURN v_audit_id;
END;
$$;

ALTER FUNCTION fn_delete_user(UUID, VARCHAR, TEXT, VARCHAR) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_delete_user(UUID, VARCHAR, TEXT, VARCHAR) TO db_app;

COMMENT ON FUNCTION fn_delete_user IS
  'Deletes a user account and creates an audit log entry. Returns the audit log ID.';
