#!/bin/bash

# List all users with manually granted premium access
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

# Execute the list function
print_header "Users with manually granted premium access:"
echo ""

RESULT=$(psql "$DATABASE_URL" -c "SELECT * FROM fn_list_manual_premium_users();" 2>&1)

if [ $? -eq 0 ]; then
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
