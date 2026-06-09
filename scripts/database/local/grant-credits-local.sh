#!/bin/bash

# Grant promotional icon credits to a user (LOCAL DEVELOPMENT).
#
# Runs apps/backend/scripts/admin-grant-credits.ts directly against the local
# dev database (no Cloud Run Job). Reads DATABASE_URL from apps/backend/.env.local.
#
# Usage:
#   ./scripts/database/local/grant-credits-local.sh <user-email> <amount> <reason> [granted-by]
#
# Example:
#   ./scripts/database/local/grant-credits-local.sh test@example.com 100 "Local testing"
#
# Flow: dry-run preview (writes nothing, shows the planned before/after balance)
# -> confirmation -> commit. The prod equivalent runs the same script as a
# Cloud Run Job: scripts/database/prod/grant-credits.sh

set -euo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

print_error()   { echo -e "${RED}Error: $1${NC}" >&2; }
print_success() { echo -e "${GREEN}✓ $1${NC}"; }
print_info()    { echo -e "${YELLOW}ℹ $1${NC}"; }
print_debug()   { echo -e "${BLUE}🔍 $1${NC}"; }

usage() {
    echo "Usage: $0 <user-email> <amount> <reason> [granted-by]"
    echo ""
    echo "Example:"
    echo "  $0 test@example.com 100 \"Local testing\""
}

# ----- Argument validation -----
EMAIL="${1:-}"
AMOUNT="${2:-}"
REASON="${3:-}"
GRANTED_BY="${4:-${USER:-grant-credits-local}}"

if [ -z "$EMAIL" ] || [ -z "$AMOUNT" ] || [ -z "$REASON" ]; then
    print_error "user-email, amount, and reason are all required"
    usage
    exit 1
fi

if ! [[ "$AMOUNT" =~ ^[1-9][0-9]*$ ]]; then
    print_error "amount must be a positive integer: $AMOUNT"
    exit 1
fi

# ----- Locate the backend and its local DATABASE_URL -----
BACKEND_DIR="$(dirname "$0")/../../../apps/backend"
ENV_FILE="$BACKEND_DIR/.env.local"

if [ ! -f "$ENV_FILE" ]; then
    print_error "apps/backend/.env.local not found at $ENV_FILE"
    exit 1
fi

# bun auto-loads .env.local from the working directory (run_grant cds into
# apps/backend), so the URL is never parsed here - just fail fast if missing.
if ! grep -q "^DATABASE_URL=" "$ENV_FILE"; then
    print_error "DATABASE_URL not found in apps/backend/.env.local"
    exit 1
fi

print_info "Using local database from apps/backend/.env.local (loaded by bun)"

# ----- Run the admin script (mode: preview | execute) -----
# admin-grant-credits.ts imports siblings relatively, so run it from apps/backend.
# Two branches (rather than an "${extra[@]}" array) keep this safe under the
# macOS-default bash 3.2, where expanding an empty array with `set -u` errors.
run_grant() {
    local mode="$1" # "preview" or "execute"
    if [ "$mode" = "execute" ]; then
        ( cd "$BACKEND_DIR" && bun run scripts/admin-grant-credits.ts \
            --email "$EMAIL" --amount "$AMOUNT" --reason "$REASON" --granted-by "$GRANTED_BY" --execute )
    else
        ( cd "$BACKEND_DIR" && bun run scripts/admin-grant-credits.ts \
            --email "$EMAIL" --amount "$AMOUNT" --reason "$REASON" --granted-by "$GRANTED_BY" )
    fi
}

# ----- 1. Dry-run preview -----
echo ""
print_info "⚠️  LOCAL DATABASE - previewing grant (dry-run, nothing is written)..."
if ! run_grant preview; then
    print_error "Dry-run preview failed (see output above). Aborting."
    exit 1
fi

# ----- 2. Confirmation (required - never commits without it) -----
echo ""
echo "  User:       $EMAIL"
echo "  Amount:     +$AMOUNT credit(s)"
echo "  Reason:     $REASON"
echo "  Granted by: $GRANTED_BY"
echo ""
if [ ! -t 0 ]; then
    print_error "stdin is not a TTY - refusing to commit without an interactive confirmation."
    print_info "For automation, run the underlying script directly: cd apps/backend && bun run scripts/admin-grant-credits.ts ... --execute"
    exit 1
fi
read -p "Commit this grant to the LOCAL database? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled - nothing was written."
    exit 0
fi

# ----- 3. Commit the grant -----
echo ""
print_info "Committing the grant on the local database..."
if run_grant execute; then
    echo ""
    print_success "Grant committed. The new balance is shown in the output above."
else
    print_error "Grant execution failed (see output above)."
    exit 1
fi
