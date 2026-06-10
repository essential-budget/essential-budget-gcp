#!/bin/bash

# Grant manual premium access to user(s) by email (PRODUCTION).
# This allows specific users to have premium access without a Stripe subscription.
#
# Runs apps/backend/scripts/admin-premium.ts via the shared backend-admin
# Cloud Run Job (see lib/admin-job.sh): in-VPC, Cloud SQL Auth socket with
# passwordless IAM auth, prod public IP NEVER enabled. The mutation itself is
# the existing fn_grant_manual_premium database function, now called with
# parameterized SQL instead of an interpolated psql heredoc.
#
# Usage:
#   ./scripts/database/prod/grant-premium.sh <user-email(s)> <reason> [granted-by]
#
# Examples:
#   Single user:    ./grant-premium.sh user@example.com "Testing premium features"
#   Multiple users: ./grant-premium.sh "user1@ex.com,user2@ex.com" "Beta testers" admin@example.com
#
# Flow: deploy/refresh the job -> dry-run preview (writes nothing, shows each
# user's current state) -> production confirmation -> commit -> per-user results.
# The preview aborts if any email does not match a user.

set -euo pipefail

source "$(dirname "$0")/lib/admin-job.sh"

usage() {
    echo "Usage: $0 <user-email(s)> <reason> [granted-by]"
    echo ""
    echo "Examples:"
    echo "  Single user:    $0 user@example.com \"Testing premium features\""
    echo "  Multiple users: $0 \"user1@ex.com,user2@ex.com\" \"Beta testers\" admin@example.com"
}

# ----- Argument validation (detailed per-email validation happens in the TS script) -----
EMAILS="${1:-}"
REASON="${2:-}"
GRANTED_BY="${3:-}"

if [ -z "$EMAILS" ] || [ -z "$REASON" ]; then
    print_error "user-email(s) and reason are both required"
    usage
    exit 1
fi

admin_job_reject_pipes "$EMAILS" "$REASON" "$GRANTED_BY"

# ----- Authenticate / identify operator -----
admin_job_require_account

# Default granted-by to the operator's gcloud account, then $USER.
if [ -z "$GRANTED_BY" ]; then
    GRANTED_BY="${ADMIN_JOB_ACCOUNT:-${USER:-grant-premium-script}}"
fi

# ----- 1. Deploy / refresh the job -----
admin_job_deploy

# ----- 2. Dry-run preview (writes nothing) -----
echo ""
print_info "Previewing the premium grant (dry-run - nothing is written)..."
if ! admin_job_run abort \
    'exec bun run scripts/admin-premium.ts grant --emails "$A1" --reason "$A2" --granted-by "$A3"' \
    "$EMAILS" "$REASON" "$GRANTED_BY"; then
    print_error "Dry-run preview failed (see output above). Aborting - nothing was written."
    exit 1
fi

# ----- 3. Production confirmation -----
echo ""
print_info "⚠️  PRODUCTION DATABASE - about to grant manual premium access:"
echo "  User(s):    $EMAILS"
echo "  Reason:     $REASON"
echo "  Granted by: $GRANTED_BY"
echo ""
read -p "Commit this grant to PRODUCTION? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled - nothing was written."
    exit 0
fi

# ----- 4. Commit the grant -----
echo ""
print_info "Committing the premium grant on production..."
if admin_job_run warn \
    'exec bun run scripts/admin-premium.ts grant --emails "$A1" --reason "$A2" --granted-by "$A3" --execute' \
    "$EMAILS" "$REASON" "$GRANTED_BY"; then
    echo ""
    print_success "Premium grant committed. Per-user results are shown in the output above."
    print_info "To revoke access, run: ./scripts/database/prod/revoke-premium.sh <email>"
else
    print_error "Premium grant reported a failure (see per-user results above). Re-running is safe for users that failed - the grant is an idempotent flag update."
    exit 1
fi
