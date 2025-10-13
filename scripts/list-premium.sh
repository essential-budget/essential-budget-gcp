#!/bin/bash

# List all users with manually granted premium access (PRODUCTION ONLY)
# Usage: ./scripts/list-premium.sh

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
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

print_header() {
    echo -e "${BLUE}$1${NC}"
}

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

# Execute the list function
echo ""
print_header "Users with manually granted premium access (PRODUCTION):"
echo ""

if RESULT=$(psql "$DATABASE_URL" -c "SELECT * FROM fn_list_manual_premium_users();" 2>&1); then
    echo "$RESULT"
    echo ""

    # Count rows (subtract header rows)
    COUNT=$(echo "$RESULT" | grep -c "^" || echo "0")
    COUNT=$((COUNT - 3)) # Subtract header, separator, and row count line

    if [ "$COUNT" -gt 0 ]; then
        print_success "Found $COUNT user(s) with manual premium access"
    else
        print_info "No users with manual premium access found"
    fi
else
    print_error "Failed to list premium users"
    echo "$RESULT"
    exit 1
fi
