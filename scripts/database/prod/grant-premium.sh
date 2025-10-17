#!/bin/bash

# Grant manual premium access to a user by email (PRODUCTION ONLY)
# This allows specific users to have premium access without a Stripe subscription
# Usage: ./scripts/grant-premium.sh <user-email> <reason> [admin-email]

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
    echo "Usage: $0 <user-email> <reason> [admin-email]"
    echo ""
    echo "Examples:"
    echo "  $0 user@example.com \"Testing premium features\""
    echo "  $0 user@example.com \"Support ticket #123\" admin@example.com"
    exit 1
fi

if [ -z "$2" ]; then
    print_error "Reason is required"
    echo "Usage: $0 <user-email> <reason> [admin-email]"
    exit 1
fi

USER_EMAIL="$1"
REASON="$2"
ADMIN_EMAIL="${3:-script@eb.app}"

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

# Confirm action with user
echo ""
print_info "⚠️  PRODUCTION DATABASE - About to grant premium access:"
echo "  User:       $USER_EMAIL"
echo "  Reason:     $REASON"
echo "  Granted by: $ADMIN_EMAIL"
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

# Execute the grant function
print_info "Granting premium access on production database..."

RESULT=$(psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<EOF
SELECT * FROM fn_grant_manual_premium(
    '$USER_EMAIL',
    '$REASON',
    '$ADMIN_EMAIL'
);
EOF
)

if [ $? -eq 0 ]; then
    print_success "Premium access granted successfully!"
    echo ""
    echo "Results:"
    echo "$RESULT"
    echo ""
    print_info "The user will have premium access immediately."
    print_info "To revoke access, run: ./scripts/database/prod/revoke-premium.sh $USER_EMAIL"
else
    print_error "Failed to grant premium access"
    echo "Error output:"
    echo "$RESULT"
    exit 1
fi
