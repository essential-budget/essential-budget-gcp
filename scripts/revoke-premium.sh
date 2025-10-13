#!/bin/bash

# Revoke manual premium access from a user by email (PRODUCTION ONLY)
# This removes the manual override but preserves any Stripe subscription
# Usage: ./scripts/revoke-premium.sh <user-email>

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

# Check if required arguments are provided
if [ -z "$1" ]; then
    print_error "User email is required"
    echo "Usage: $0 <user-email>"
    echo ""
    echo "Example:"
    echo "  $0 user@example.com"
    exit 1
fi

USER_EMAIL="$1"

# Get the password from Secret Manager
print_info "Retrieving production database credentials..."
PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project=your-firebase-app)

if [ -z "$PASSWORD" ]; then
    print_error "Could not retrieve password from Secret Manager"
    exit 1
fi

# Confirm action with user
echo ""
print_info "⚠️  PRODUCTION DATABASE - About to revoke manual premium access for: $USER_EMAIL"
echo ""
echo "Note: If the user has an active Stripe subscription, they will retain premium access."
echo "      This only removes the manual override."
echo ""
read -p "Continue? (y/N) " -n 1 -r
echo ""

if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled"
    exit 0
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

# Execute the revoke function
print_info "Revoking manual premium access on production database..."

if RESULT=$(psql "$DATABASE_URL" <<EOF
SELECT * FROM fn_revoke_manual_premium('$USER_EMAIL');
EOF
); then
    print_success "Manual premium access revoked successfully!"
    echo ""
    echo "Results:"
    echo "$RESULT"
    echo ""
    print_info "The manual override has been removed."
else
    print_error "Failed to revoke premium access"
    exit 1
fi
