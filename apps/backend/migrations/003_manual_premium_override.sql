-- ============================================================================
-- MANUAL PREMIUM OVERRIDE MIGRATION
-- ============================================================================
-- Adds support for manually granting premium access to select users
-- without requiring a Stripe subscription.
--
-- Use case: Testing, support tickets, influencers, team members, etc.
--
-- The manual_override field on the users table takes precedence over
-- Stripe subscription status, allowing admins to grant premium access
-- independent of payment.

-- Add manual override fields to users table
ALTER TABLE users
ADD COLUMN IF NOT EXISTS manual_premium_override BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS manual_premium_reason TEXT,
ADD COLUMN IF NOT EXISTS manual_premium_set_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS manual_premium_set_by TEXT;

-- Add comment to explain the fields
COMMENT ON COLUMN users.manual_premium_override IS 'When true, user has premium access regardless of Stripe status. Used for manual grants by admins.';
COMMENT ON COLUMN users.manual_premium_reason IS 'Why premium was manually granted (e.g., "Testing", "Support ticket #123", "Team member")';
COMMENT ON COLUMN users.manual_premium_set_at IS 'When the manual premium override was set';
COMMENT ON COLUMN users.manual_premium_set_by IS 'Who set the manual override (admin email or system)';

-- Create index for querying manually overridden users
CREATE INDEX IF NOT EXISTS idx_users_manual_premium_override
ON users(manual_premium_override)
WHERE manual_premium_override = true;

-- Function to grant manual premium access
CREATE OR REPLACE FUNCTION fn_grant_manual_premium(
  p_user_email TEXT,
  p_reason TEXT,
  p_set_by TEXT
)
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  previous_status TEXT,
  new_status TEXT,
  message TEXT
) AS $$
DECLARE
  v_user_id UUID;
  v_had_override BOOLEAN;
BEGIN
  -- Get user ID and current override status from email
  SELECT users.id, users.manual_premium_override
  INTO v_user_id, v_had_override
  FROM users
  WHERE users.email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Update user with manual premium override
  UPDATE users
  SET
    manual_premium_override = true,
    manual_premium_reason = p_reason,
    manual_premium_set_at = NOW(),
    manual_premium_set_by = p_set_by,
    updated_at = NOW()
  WHERE users.id = v_user_id;

  -- Return result
  RETURN QUERY
  SELECT
    v_user_id,
    p_user_email,
    CASE WHEN v_had_override THEN 'manual_premium' ELSE 'normal' END::TEXT,
    'manual_premium'::TEXT,
    'Premium access granted successfully'::TEXT;
END;
$$ LANGUAGE plpgsql;

-- Function to revoke manual premium access
CREATE OR REPLACE FUNCTION fn_revoke_manual_premium(
  p_user_email TEXT
)
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  message TEXT
) AS $$
DECLARE
  v_user_id UUID;
BEGIN
  -- Get user ID from email
  SELECT users.id INTO v_user_id
  FROM users
  WHERE users.email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Update user to remove manual override
  UPDATE users
  SET
    manual_premium_override = false,
    manual_premium_reason = NULL,
    manual_premium_set_at = NULL,
    manual_premium_set_by = NULL,
    updated_at = NOW()
  WHERE users.id = v_user_id;

  -- Return result
  RETURN QUERY
  SELECT
    v_user_id,
    p_user_email,
    'Manual premium access revoked'::TEXT;
END;
$$ LANGUAGE plpgsql;

-- Function to list all manually granted premium users
CREATE OR REPLACE FUNCTION fn_list_manual_premium_users()
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  has_stripe_subscription BOOLEAN,
  reason TEXT,
  granted_at TIMESTAMPTZ,
  granted_by TEXT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.email,
    EXISTS(
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = u.id
        AND s.stripe_subscription_id IS NOT NULL
        AND s.status IN ('active', 'premium')
    ) as has_stripe_subscription,
    u.manual_premium_reason,
    u.manual_premium_set_at,
    u.manual_premium_set_by
  FROM users u
  WHERE u.manual_premium_override = true
  ORDER BY u.manual_premium_set_at DESC;
END;
$$ LANGUAGE plpgsql;

-- Helper function to check if user has premium access (manual or subscription)
CREATE OR REPLACE FUNCTION fn_user_has_premium(
  p_user_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_has_premium BOOLEAN;
BEGIN
  -- Check if user has manual override OR active subscription
  SELECT (
    u.manual_premium_override = true
    OR
    EXISTS(
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = p_user_id
        AND s.status IN ('active', 'premium', 'trial')
        AND s.tier IN ('premium', 'enterprise')
    )
  ) INTO v_has_premium
  FROM users u
  WHERE u.id = p_user_id;

  RETURN COALESCE(v_has_premium, false);
END;
$$ LANGUAGE plpgsql;

-- Add audit log entry for manual override changes
-- (Uses existing audit_logs table from 001_shared.sql)
CREATE OR REPLACE FUNCTION fn_audit_manual_premium_override()
RETURNS TRIGGER AS $$
BEGIN
  -- Only log when manual_premium_override changes
  IF (TG_OP = 'UPDATE' AND OLD.manual_premium_override != NEW.manual_premium_override) THEN
    INSERT INTO audit_logs (
      user_id,
      action,
      resource,
      resource_id,
      details,
      correlation_id,
      success,
      metadata
    ) VALUES (
      NEW.id,
      CASE WHEN NEW.manual_premium_override THEN 'grant_manual_premium' ELSE 'revoke_manual_premium' END,
      'user',
      NEW.id,
      CASE
        WHEN NEW.manual_premium_override THEN
          format('Premium manually granted. Reason: %s', NEW.manual_premium_reason)
        ELSE
          'Manual premium access revoked'
      END,
      NULL,
      true,
      jsonb_build_object(
        'manual_premium_override', NEW.manual_premium_override,
        'set_by', NEW.manual_premium_set_by,
        'reason', NEW.manual_premium_reason
      )
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for audit logging
DROP TRIGGER IF EXISTS audit_manual_premium_override_changes ON users;
CREATE TRIGGER audit_manual_premium_override_changes
  AFTER UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_manual_premium_override();

-- Grant necessary permissions (adjust role as needed for your setup)
-- GRANT EXECUTE ON FUNCTION fn_grant_manual_premium TO admin_role;
-- GRANT EXECUTE ON FUNCTION fn_revoke_manual_premium TO admin_role;
-- GRANT EXECUTE ON FUNCTION fn_list_manual_premium_users TO admin_role;
-- GRANT EXECUTE ON FUNCTION fn_user_has_premium TO backend_app;
