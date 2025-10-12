#!/bin/bash

# Grant manual premium access to a user by email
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
print_info "About to grant premium access:"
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

# Execute the grant function
print_info "Granting premium access..."

RESULT=$(psql "$DATABASE_URL" <<EOF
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
    print_info "To revoke access, run: ./scripts/revoke-premium.sh $USER_EMAIL"
else
    print_error "Failed to grant premium access"
    exit 1
fi
