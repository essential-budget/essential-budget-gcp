#!/bin/bash
# Check if the manual premium override migration has been run on production
# and verify the current state of subscriptions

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
    # Need to authenticate
    print_info "Authentication required. Opening browser for sign-in..."
    gcloud auth login --update-adc --quiet

    # Set the project again after login
    gcloud config set project your-firebase-app --quiet

    # Verify we can now access secrets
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
print_info "=== Checking Migration Status ==="
echo ""

# Check if migration 003 has been run
psql "$DATABASE_URL" <<EOF
SELECT
    CASE
        WHEN EXISTS (SELECT 1 FROM migrations WHERE name = '003_manual_premium_override.sql')
        THEN '✓ Migration 003_manual_premium_override.sql HAS been executed'
        ELSE '✗ Migration 003_manual_premium_override.sql HAS NOT been executed'
    END as migration_status;
EOF

echo ""
print_info "=== Checking Function Existence ==="
echo ""

# Check if the function exists
psql "$DATABASE_URL" <<EOF
SELECT
    CASE
        WHEN EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON p.pronamespace = n.oid
            WHERE n.nspname = 'public' AND p.proname = 'fn_grant_manual_premium'
        )
        THEN '✓ Function fn_grant_manual_premium EXISTS'
        ELSE '✗ Function fn_grant_manual_premium DOES NOT EXIST'
    END as function_status;
EOF

echo ""
print_info "=== Checking Users Table Structure ==="
echo ""

# Check if manual_premium_override column exists
psql "$DATABASE_URL" <<EOF
SELECT
    column_name,
    data_type,
    is_nullable
FROM information_schema.columns
WHERE table_name = 'users'
    AND column_name IN ('manual_premium_override', 'manual_premium_reason', 'manual_premium_set_at', 'manual_premium_set_by')
ORDER BY column_name;
EOF

echo ""
print_info "=== Checking Manual Premium Users ==="
echo ""

# Check users with manual premium override
psql "$DATABASE_URL" <<EOF
SELECT
    COUNT(*) as total_users,
    COUNT(*) FILTER (WHERE manual_premium_override = true) as manual_premium_count
FROM users;
EOF

echo ""
print_info "=== Checking Subscriptions ==="
echo ""

# Check subscriptions table contents
psql "$DATABASE_URL" <<EOF
SELECT
    COUNT(*) as total_subscriptions,
    COUNT(*) FILTER (WHERE tier = 'premium') as premium_tier_count,
    COUNT(*) FILTER (WHERE status IN ('active', 'premium')) as active_count
FROM subscriptions;
EOF

echo ""
print_info "=== List All Manually Granted Premium Users ==="
echo ""

# Try to call the function if it exists
psql "$DATABASE_URL" <<EOF
DO \$\$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON p.pronamespace = n.oid
        WHERE n.nspname = 'public' AND p.proname = 'fn_list_manual_premium_users'
    ) THEN
        PERFORM * FROM fn_list_manual_premium_users();
        IF NOT FOUND THEN
            RAISE NOTICE 'Function exists but returned no results';
        END IF;
    ELSE
        RAISE NOTICE 'Function fn_list_manual_premium_users does not exist';
    END IF;
END \$\$;

-- Show results if any
SELECT * FROM fn_list_manual_premium_users();
EOF

echo ""
print_success "Diagnostic check complete!"
