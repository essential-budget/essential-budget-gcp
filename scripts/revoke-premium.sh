#!/bin/bash

# Revoke manual premium access from a user by email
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

# Determine which database to use
if [ -f "apps/backend/.env.local" ]; then
    print_info "Loading database credentials from apps/backend/.env.local"
    source apps/backend/.env.local
elif [ -f ".env.local" ]; then
    print_info "Loading database credentials from .env.local"
    source .env.local
else
    print_error "No .env.local file found. Cannot connect to database."
    exit 1
fi

if [ -z "$DATABASE_URL" ]; then
    print_error "DATABASE_URL not set in .env.local"
    exit 1
fi

# Confirm action with user
print_info "About to revoke manual premium access for: $USER_EMAIL"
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

# Execute the revoke function
print_info "Revoking manual premium access..."

RESULT=$(psql "$DATABASE_URL" <<EOF
SELECT * FROM fn_revoke_manual_premium('$USER_EMAIL');
EOF
)

if [ $? -eq 0 ]; then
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
