#!/bin/bash

# Revoke manual premium access from a user by email (LOCAL DEVELOPMENT)
# Usage: ./scripts/database/local/revoke-premium-local.sh <user-email>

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

# Get DATABASE_URL from apps/backend/.env.local
ENV_FILE="$(dirname "$0")/../../../apps/backend/.env.local"

if [ ! -f "$ENV_FILE" ]; then
    print_error "apps/backend/.env.local not found at $ENV_FILE"
    exit 1
fi

# Extract DATABASE_URL from .env.local (use first match only)
DATABASE_URL=$(grep -m 1 "^DATABASE_URL=" "$ENV_FILE" | cut -d '=' -f 2- | tr -d '"' | tr -d "'")

if [ -z "$DATABASE_URL" ]; then
    print_error "DATABASE_URL not found in apps/backend/.env.local"
    exit 1
fi

print_info "Using local database from apps/backend/.env.local"

# Confirm action with user
echo ""
print_info "⚠️  LOCAL DATABASE - About to revoke manual premium access for: $USER_EMAIL"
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
print_info "Revoking manual premium access on local database..."

RESULT=$(psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<EOF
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
    echo "Error output:"
    echo "$RESULT"
    exit 1
fi
