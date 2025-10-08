#!/bin/bash

# Insert mock premium subscriptions for specified users
# This script creates premium subscriptions with 1-year validity
# Usage: ./scripts/insert-mock-premium-subscriptions.sh

set -e

# User IDs to grant premium subscriptions
USER_IDS=(
  "ebac17d5-27b6-4c01-8aad-cbf7d98a089d"
  "ce74a8f4-cc0d-4330-abc6-e2b736718497"
  "cf770bd9-af5b-4a8c-a8c6-fd9130b6dea2"
)

echo "Inserting mock premium subscriptions for production..."
echo ""

# Get the password from Secret Manager
echo "Retrieving database password..."
PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    echo "ERROR: Could not retrieve password from Secret Manager"
    exit 1
fi

# Start Cloud SQL Proxy in the background
echo "Starting Cloud SQL Proxy..."
/opt/homebrew/bin/cloud-sql-proxy your-firebase-app:us-central1:your-app-prod --port 5433 &
PROXY_PID=$!

# Wait for proxy to be ready
echo "Waiting for proxy to be ready..."
sleep 3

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
  'premium',
  'premium',
  NULL, -- Mock subscription (not from payment provider)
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
PGPASSWORD="$PASSWORD" psql -h localhost -p 5433 -U backend-app -d my-eb-app <<EOF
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
  'ebac17d5-27b6-4c01-8aad-cbf7d98a089d'::UUID,
  'ce74a8f4-cc0d-4330-abc6-e2b736718497'::UUID,
  'cf770bd9-af5b-4a8c-a8c6-fd9130b6dea2'::UUID
)
ORDER BY created_at;
EOF

# Stop the proxy
echo ""
echo "Stopping Cloud SQL Proxy..."
kill $PROXY_PID 2>/dev/null || true

echo ""
echo "✅ Mock premium subscriptions inserted successfully!"
