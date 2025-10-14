#!/bin/bash
# Migrate manual premium override from subscriptions table to users table
# This script safely moves the architecture without data loss

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

print_error() {
    echo -e "${RED}✗ $1${NC}" >&2
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_info() {
    echo -e "${YELLOW}ℹ $1${NC}"
}

# Set the project first
gcloud config set project your-firebase-app --quiet 2>/dev/null || true

# Check if already authenticated and can access secrets
print_info "Checking authentication..."
if ! gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app &>/dev/null; then
    print_info "Authentication required. Opening browser for sign-in..."
    gcloud auth login --update-adc --quiet
    gcloud config set project your-firebase-app --quiet

    if ! gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app &>/dev/null; then
        print_error "Unable to access Secret Manager."
        echo "You may need to grant your account the 'Secret Manager Secret Accessor' role."
        exit 1
    fi
else
    print_success "Already authenticated"
fi

# Get the password from Secret Manager
PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    print_error "Could not retrieve password from Secret Manager"
    exit 1
fi

# Start Cloud SQL Proxy in the background
print_info "Starting Cloud SQL Proxy..."
/opt/homebrew/bin/cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 &
PROXY_PID=$!

# Ensure proxy is killed on script exit
trap "kill $PROXY_PID 2>/dev/null || true" EXIT

# Wait for proxy to be ready
sleep 3

# Set DATABASE_URL to use the proxy
DATABASE_URL="postgresql://backend-app:${PASSWORD}@localhost:5433/my-eb-app"

echo ""
print_info "⚠️  PRODUCTION DATABASE - This will migrate manual premium from subscriptions to users table"
echo ""
read -p "Continue? (y/N) " -n 1 -r
echo ""

if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled"
    exit 0
fi

echo ""
print_info "=== Step 1: Checking if old schema exists ==="
echo ""

OLD_SCHEMA_EXISTS=$(psql "$DATABASE_URL" -t -c "
    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'subscriptions'
        AND column_name = 'manual_override'
    );
")

if [[ "$OLD_SCHEMA_EXISTS" == *"f"* ]]; then
    print_info "Old schema not found in subscriptions table. Skipping data migration."
    SKIP_DATA_MIGRATION=true
else
    print_success "Old schema found in subscriptions table"
    SKIP_DATA_MIGRATION=false
fi

echo ""
print_info "=== Step 2: Adding new columns to users table ==="
echo ""

psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'EOF'
-- Add manual override fields to users table
ALTER TABLE users
ADD COLUMN IF NOT EXISTS manual_premium_override BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS manual_premium_reason TEXT,
ADD COLUMN IF NOT EXISTS manual_premium_set_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS manual_premium_set_by TEXT;

-- Add comments
COMMENT ON COLUMN users.manual_premium_override IS 'When true, user has premium access regardless of Stripe status. Used for manual grants by admins.';
COMMENT ON COLUMN users.manual_premium_reason IS 'Why premium was manually granted (e.g., "Testing", "Support ticket #123", "Team member")';
COMMENT ON COLUMN users.manual_premium_set_at IS 'When the manual premium override was set';
COMMENT ON COLUMN users.manual_premium_set_by IS 'Who set the manual override (admin email or system)';

-- Create index for querying manually overridden users
CREATE INDEX IF NOT EXISTS idx_users_manual_premium_override
ON users(manual_premium_override)
WHERE manual_premium_override = true;
EOF

if [ $? -eq 0 ]; then
    print_success "Columns added to users table successfully!"
else
    print_error "Failed to add columns to users table"
    exit 1
fi

if [ "$SKIP_DATA_MIGRATION" = false ]; then
    echo ""
    print_info "=== Step 3: Migrating data from subscriptions to users ==="
    echo ""

    psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'EOF'
-- Migrate manual override data from subscriptions to users
UPDATE users u
SET
    manual_premium_override = s.manual_override,
    manual_premium_reason = s.manual_override_reason,
    manual_premium_set_at = s.manual_override_set_at,
    manual_premium_set_by = s.manual_override_set_by
FROM subscriptions s
WHERE u.id = s.user_id
    AND s.manual_override = true;
EOF

    if [ $? -eq 0 ]; then
        print_success "Data migrated successfully!"

        # Show what was migrated
        MIGRATED_COUNT=$(psql "$DATABASE_URL" -t -c "SELECT COUNT(*) FROM users WHERE manual_premium_override = true;")
        print_info "Migrated $MIGRATED_COUNT user(s) with manual premium override"
    else
        print_error "Failed to migrate data"
        exit 1
    fi

    echo ""
    print_info "=== Step 4: Removing old columns from subscriptions table ==="
    echo ""

    psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'EOF'
-- Remove old columns and trigger
DROP TRIGGER IF EXISTS audit_manual_override_changes ON subscriptions;
DROP INDEX IF EXISTS idx_subscriptions_manual_override;

ALTER TABLE subscriptions
DROP COLUMN IF EXISTS manual_override,
DROP COLUMN IF EXISTS manual_override_reason,
DROP COLUMN IF EXISTS manual_override_set_at,
DROP COLUMN IF EXISTS manual_override_set_by;
EOF

    if [ $? -eq 0 ]; then
        print_success "Old columns removed from subscriptions table!"
    else
        print_error "Failed to remove old columns"
        exit 1
    fi
fi

echo ""
print_info "=== Step 5: Updating database functions ==="
echo ""

psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<'EOF'
-- Drop old trigger and function if they exist
DROP TRIGGER IF EXISTS audit_manual_override_changes ON subscriptions;
DROP FUNCTION IF EXISTS fn_audit_manual_override();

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

-- Create trigger for audit logging on users table
DROP TRIGGER IF EXISTS audit_manual_premium_override_changes ON users;
CREATE TRIGGER audit_manual_premium_override_changes
  AFTER UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_manual_premium_override();
EOF

if [ $? -eq 0 ]; then
    print_success "Database functions updated successfully!"
else
    print_error "Failed to update database functions"
    exit 1
fi

echo ""
print_success "=== Migration Complete! ==="
echo ""
print_info "Manual premium override has been moved from subscriptions to users table"
print_info "You can now use the grant-premium.sh script to grant premium access"
