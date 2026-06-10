#!/bin/bash

# Revoke manual premium access from a user by email (PRODUCTION).
# This removes the manual override but preserves any Stripe subscription.
#
# Runs apps/backend/scripts/admin-premium.ts via the shared backend-admin
# Cloud Run Job (see lib/admin-job.sh): in-VPC, Cloud SQL Auth socket with
# passwordless IAM auth, prod public IP NEVER enabled. The mutation itself is
# the existing fn_revoke_manual_premium database function.
#
# Usage:
#   ./scripts/database/prod/revoke-premium.sh <user-email>
#
# Flow: deploy/refresh the job -> dry-run preview (writes nothing, shows the
# user's current state) -> production confirmation -> commit.

set -euo pipefail

source "$(dirname "$0")/lib/admin-job.sh"

# ----- Argument validation -----
EMAIL="${1:-}"

if [ -z "$EMAIL" ]; then
    print_error "User email is required"
    echo "Usage: $0 <user-email>"
    echo ""
    echo "Example:"
    echo "  $0 user@example.com"
    exit 1
fi

if [[ "$EMAIL" != *@*.* ]]; then
    print_error "user-email does not look like an email address: $EMAIL"
    exit 1
fi

admin_job_reject_pipes "$EMAIL"

# ----- Authenticate / identify operator -----
admin_job_require_account

# ----- 1. Deploy / refresh the job -----
admin_job_deploy

# ----- 2. Dry-run preview (writes nothing) -----
echo ""
print_info "Previewing the revoke (dry-run - nothing is written)..."
if ! admin_job_run abort \
    'exec bun run scripts/admin-premium.ts revoke --email "$A1"' \
    "$EMAIL"; then
    print_error "Dry-run preview failed (see output above). Aborting - nothing was written."
    exit 1
fi

# ----- 3. Production confirmation -----
echo ""
print_info "⚠️  PRODUCTION DATABASE - about to revoke manual premium access:"
echo "  User: $EMAIL"
echo ""
echo "Note: If the user has an active Stripe subscription, they will retain"
echo "      premium access. This only removes the manual override."
echo ""
read -p "Commit this revoke to PRODUCTION? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled - nothing was written."
    exit 0
fi

# ----- 4. Commit the revoke -----
echo ""
print_info "Committing the revoke on production..."
if admin_job_run warn \
    'exec bun run scripts/admin-premium.ts revoke --email "$A1" --execute' \
    "$EMAIL"; then
    echo ""
    print_success "Manual premium access revoked."
else
    print_error "Revoke execution failed (see output above). Re-running is safe - the revoke is an idempotent flag update."
    exit 1
fi
