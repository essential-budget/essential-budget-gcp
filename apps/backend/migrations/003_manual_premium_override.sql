-- ============================================================================
-- MANUAL PREMIUM OVERRIDE MIGRATION
-- ============================================================================
-- Adds support for manually granting premium access to select users
-- without requiring a Stripe subscription.
--
-- Use case: Testing, support tickets, influencers, team members, etc.
--
-- The manual_override field takes precedence over Stripe subscription status,
-- allowing admins to grant premium access independent of payment.

-- Add manual override fields to subscriptions table
ALTER TABLE subscriptions
ADD COLUMN IF NOT EXISTS manual_override BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS manual_override_reason TEXT,
ADD COLUMN IF NOT EXISTS manual_override_set_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS manual_override_set_by TEXT;

-- Add comment to explain the field
COMMENT ON COLUMN subscriptions.manual_override IS 'When true, user has premium access regardless of Stripe status. Used for manual grants by admins.';
COMMENT ON COLUMN subscriptions.manual_override_reason IS 'Why premium was manually granted (e.g., "Testing", "Support ticket #123", "Team member")';
COMMENT ON COLUMN subscriptions.manual_override_set_at IS 'When the manual override was set';
COMMENT ON COLUMN subscriptions.manual_override_set_by IS 'Who set the manual override (admin email or system)';

-- Create index for querying manually overridden subscriptions
CREATE INDEX IF NOT EXISTS idx_subscriptions_manual_override
ON subscriptions(manual_override)
WHERE manual_override = true;

-- Function to grant manual premium access
CREATE OR REPLACE FUNCTION fn_grant_manual_premium(
  p_user_email TEXT,
  p_reason TEXT,
  p_set_by TEXT
)
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  previous_tier TEXT,
  new_tier TEXT,
  message TEXT
) AS $$
DECLARE
  v_user_id UUID;
  v_previous_tier TEXT;
BEGIN
  -- Get user ID from email
  SELECT id INTO v_user_id
  FROM users
  WHERE email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Get current subscription tier if exists
  SELECT tier INTO v_previous_tier
  FROM subscriptions
  WHERE subscriptions.user_id = v_user_id;

  -- Insert or update subscription with manual override
  INSERT INTO subscriptions (
    user_id,
    tier,
    status,
    manual_override,
    manual_override_reason,
    manual_override_set_at,
    manual_override_set_by
  ) VALUES (
    v_user_id,
    'premium',
    'active',
    true,
    p_reason,
    NOW(),
    p_set_by
  )
  ON CONFLICT (user_id) DO UPDATE SET
    tier = 'premium',
    status = 'active',
    manual_override = true,
    manual_override_reason = p_reason,
    manual_override_set_at = NOW(),
    manual_override_set_by = p_set_by,
    updated_at = NOW();

  -- Return result
  RETURN QUERY
  SELECT
    v_user_id,
    p_user_email,
    COALESCE(v_previous_tier, 'none')::TEXT,
    'premium'::TEXT,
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
  v_has_stripe_sub BOOLEAN;
BEGIN
  -- Get user ID from email
  SELECT id INTO v_user_id
  FROM users
  WHERE email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Check if user has active Stripe subscription
  SELECT (stripe_subscription_id IS NOT NULL AND status = 'active')
  INTO v_has_stripe_sub
  FROM subscriptions
  WHERE subscriptions.user_id = v_user_id;

  -- Update subscription to remove manual override
  UPDATE subscriptions
  SET
    manual_override = false,
    manual_override_reason = NULL,
    manual_override_set_at = NULL,
    manual_override_set_by = NULL,
    -- If no Stripe subscription, set to free tier
    tier = CASE
      WHEN v_has_stripe_sub THEN tier
      ELSE 'free'
    END,
    status = CASE
      WHEN v_has_stripe_sub THEN status
      ELSE 'free'
    END,
    updated_at = NOW()
  WHERE subscriptions.user_id = v_user_id;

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
  tier TEXT,
  reason TEXT,
  granted_at TIMESTAMPTZ,
  granted_by TEXT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.email,
    s.tier,
    s.manual_override_reason,
    s.manual_override_set_at,
    s.manual_override_set_by
  FROM users u
  JOIN subscriptions s ON u.id = s.user_id
  WHERE s.manual_override = true
  ORDER BY s.manual_override_set_at DESC;
END;
$$ LANGUAGE plpgsql;

-- Add audit log entry for manual override changes
-- (Uses existing audit_logs table from 001_shared.sql)
CREATE OR REPLACE FUNCTION fn_audit_manual_override()
RETURNS TRIGGER AS $$
BEGIN
  -- Only log when manual_override changes
  IF (TG_OP = 'UPDATE' AND OLD.manual_override != NEW.manual_override) THEN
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
      NEW.user_id,
      CASE WHEN NEW.manual_override THEN 'grant_manual_premium' ELSE 'revoke_manual_premium' END,
      'subscription',
      NEW.id,
      CASE
        WHEN NEW.manual_override THEN
          format('Premium manually granted. Reason: %s', NEW.manual_override_reason)
        ELSE
          'Manual premium access revoked'
      END,
      NULL,
      true,
      jsonb_build_object(
        'manual_override', NEW.manual_override,
        'tier', NEW.tier,
        'set_by', NEW.manual_override_set_by,
        'reason', NEW.manual_override_reason
      )
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for audit logging
DROP TRIGGER IF EXISTS audit_manual_override_changes ON subscriptions;
CREATE TRIGGER audit_manual_override_changes
  AFTER UPDATE ON subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_manual_override();

-- Grant necessary permissions (adjust role as needed for your setup)
-- GRANT EXECUTE ON FUNCTION fn_grant_manual_premium TO admin_role;
-- GRANT EXECUTE ON FUNCTION fn_revoke_manual_premium TO admin_role;
-- GRANT EXECUTE ON FUNCTION fn_list_manual_premium_users TO admin_role;
