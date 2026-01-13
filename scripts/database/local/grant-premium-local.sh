#!/bin/bash

# Grant manual premium access to user(s) by email (LOCAL DEVELOPMENT)
# Usage: ./scripts/database/local/grant-premium-local.sh <user-email(s)> <reason> [admin-email]
#
# Examples:
#   Single user:    ./grant-premium-local.sh user@example.com "Testing premium features"
#   Multiple users: ./grant-premium-local.sh "user1@ex.com,user2@ex.com,user3@ex.com" "Beta testers" admin@example.com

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

print_debug() {
    echo -e "${BLUE}🔍 $1${NC}"
}

# Check if required arguments are provided
if [ -z "$1" ]; then
    print_error "User email(s) required"
    echo "Usage: $0 <user-email(s)> <reason> [admin-email]"
    echo ""
    echo "Examples:"
    echo "  Single user:    $0 user@example.com \"Testing premium features\""
    echo "  Multiple users: $0 \"user1@ex.com,user2@ex.com\" \"Beta testers\" admin@example.com"
    exit 1
fi

if [ -z "$2" ]; then
    print_error "Reason is required"
    echo "Usage: $0 <user-email(s)> <reason> [admin-email]"
    exit 1
fi

USER_EMAILS="$1"
REASON="$2"
ADMIN_EMAIL="${3:-script@eb.app}"

# Parse comma-delimited emails into an array
IFS=',' read -ra EMAIL_ARRAY <<< "$USER_EMAILS"

# Trim whitespace from each email
for i in "${!EMAIL_ARRAY[@]}"; do
    EMAIL_ARRAY[$i]=$(echo "${EMAIL_ARRAY[$i]}" | xargs)
done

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

# Confirm action with user (skip if non-interactive)
echo ""
print_info "⚠️  LOCAL DATABASE - About to grant premium access:"
echo "  User(s):    ${#EMAIL_ARRAY[@]} email(s)"
for email in "${EMAIL_ARRAY[@]}"; do
    echo "              - $email"
done
echo "  Reason:     $REASON"
echo "  Granted by: $ADMIN_EMAIL"
echo ""

# Skip confirmation if not running interactively (e.g., called from scripts)
if [ -t 0 ]; then
    read -p "Continue? (y/N) " -n 1 -r
    echo ""

    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        print_info "Cancelled"
        exit 0
    fi
else
    print_info "Non-interactive mode - proceeding automatically"
fi

# Execute the grant function for each email
print_info "Granting premium access on local database..."
echo ""

SUCCESS_COUNT=0
FAILURE_COUNT=0
FAILED_EMAILS=()

for USER_EMAIL in "${EMAIL_ARRAY[@]}"; do
    print_debug "Processing: $USER_EMAIL"

    RESULT=$(psql "$DATABASE_URL" --set ON_ERROR_STOP=1 <<EOF 2>&1
SELECT * FROM fn_grant_manual_premium(
    '$USER_EMAIL',
    '$REASON',
    '$ADMIN_EMAIL'
);
EOF
)

    if [ $? -eq 0 ]; then
        print_success "Granted premium access to: $USER_EMAIL"
        SUCCESS_COUNT=$((SUCCESS_COUNT + 1))
    else
        print_error "Failed to grant premium access to: $USER_EMAIL"
        echo "Error output:"
        echo "$RESULT"
        FAILURE_COUNT=$((FAILURE_COUNT + 1))
        FAILED_EMAILS+=("$USER_EMAIL")
    fi
    echo ""
done

# Summary
echo "=========================================="
echo "Summary:"
echo "  ✅ Successful: $SUCCESS_COUNT"
echo "  ❌ Failed:     $FAILURE_COUNT"

if [ $FAILURE_COUNT -gt 0 ]; then
    echo ""
    echo "Failed emails:"
    for email in "${FAILED_EMAILS[@]}"; do
        echo "  - $email"
    done
fi

echo "=========================================="
echo ""

if [ $SUCCESS_COUNT -gt 0 ]; then
    print_info "Successful users will have premium access immediately."
    print_info "To revoke access, run: ./scripts/database/local/revoke-premium-local.sh <email>"
fi

# Exit with error if any grants failed
if [ $FAILURE_COUNT -gt 0 ]; then
    exit 1
fi
