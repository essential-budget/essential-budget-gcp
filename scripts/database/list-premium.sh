#!/bin/bash

# List all users with manually granted premium access (PRODUCTION ONLY)
# Usage: ./scripts/database/list-premium.sh

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Function to print colored output
print_error() {
    echo -e "${RED}Error: $1${NC}" >&2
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
    print_info "Verifying Secret Manager access..."
    if ! gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app &>/dev/null; then
        print_error "Unable to access Secret Manager."
        echo "You may need to grant your account the 'Secret Manager Secret Accessor' role."
        exit 1
    fi
else
    print_success "Already authenticated"
fi

# Get the password from Secret Manager
print_info "Retrieving production database credentials..."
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
print_info "=== Users with Manually Granted Premium Access ==="
echo ""

# Execute the list function
RESULT=$(psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<EOF
SELECT * FROM fn_list_manual_premium_users();
EOF
)

if [ $? -eq 0 ]; then
    echo "$RESULT"
    echo ""

    # Count the results
    COUNT=$(echo "$RESULT" | tail -n +3 | grep -c "^" || echo "0")

    if [ "$COUNT" -eq 0 ]; then
        print_info "No users with manual premium access found"
    else
        print_success "Found $COUNT user(s) with manual premium access"
    fi
else
    print_error "Failed to list premium users"
    echo "Error output:"
    echo "$RESULT"
    exit 1
fi
