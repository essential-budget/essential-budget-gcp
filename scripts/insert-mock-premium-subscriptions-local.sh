#!/bin/bash

# Insert mock premium subscriptions for local development
# This script creates premium subscriptions with 1-year validity
# Usage: ./scripts/insert-mock-premium-subscriptions-local.sh

set -e

# User IDs to grant premium subscriptions
USER_IDS=(
  "845c9a84-2c8f-4d00-8c33-f9fa11327660"
  "13d29b9e-08b4-49fc-bfa2-95cf74254dfa"
)

echo "Inserting mock premium subscriptions for local development..."
echo ""

# Database connection details (from .env.local)
DB_NAME="my_eb_app_dev"
DB_HOST="localhost"
DB_PORT="5432"
DB_USER="$USER"  # Postgres.app uses current system user

# Create SQL to insert premium subscriptions
SQL=""
for user_id in "${USER_IDS[@]}"; do
  SQL+="
-- Insert/update premium subscription for user $user_id
INSERT INTO subscriptions (
  user_id,
  status,
  tier,
  source,
  current_period_start,
  current_period_end
)
VALUES (
  '$user_id'::UUID,
  'active',      -- Subscription state (active, canceled, past_due, etc.)
  'premium',     -- Billing tier (free, premium, etc.)
  NULL,          -- Mock subscription (not from payment provider)
  NOW(),
  NOW() + INTERVAL '1 year'
)
ON CONFLICT (user_id) DO UPDATE
SET
  status = EXCLUDED.status,
  tier = EXCLUDED.tier,
  current_period_start = EXCLUDED.current_period_start,
  current_period_end = EXCLUDED.current_period_end,
  updated_at = NOW();
"
done

# Execute SQL
echo "Executing SQL..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" <<EOF
$SQL

-- Verify insertions
SELECT
  user_id,
  status,
  tier,
  current_period_start,
  current_period_end,
  created_at,
  updated_at
FROM subscriptions
WHERE user_id IN (
  '845c9a84-2c8f-4d00-8c33-f9fa11327660'::UUID,
  '13d29b9e-08b4-49fc-bfa2-95cf74254dfa'::UUID
)
ORDER BY created_at;
EOF

echo ""
echo "✅ Mock premium subscriptions inserted successfully!"
echo ""
echo "Note: These subscriptions have:"
echo "  - status: 'active' (subscription state)"
echo "  - tier: 'premium' (billing tier)"
echo "  - Valid for 1 year from now"
