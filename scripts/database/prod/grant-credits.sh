#!/bin/bash

# Grant promotional icon credits to a user (PRODUCTION).
#
# Runs apps/backend/scripts/admin-grant-credits.ts via the shared backend-admin
# Cloud Run Job (see lib/admin-job.sh): in-VPC, Cloud SQL Auth socket with
# passwordless IAM auth, prod public IP NEVER enabled.
#
# The grant logic lives in one tested place (creditsService.grantPromotionalCredits,
# called by admin-grant-credits.ts). This wrapper only triggers the job; it does
# not duplicate any financial logic.
#
# Usage:
#   ./scripts/database/prod/grant-credits.sh <user-email> <amount> <reason> [granted-by]
#
# Example:
#   ./scripts/database/prod/grant-credits.sh owner@example.com 500 "Testing PR #452 (promotional credit grant)"
#
# Flow: deploy/refresh the job -> dry-run preview (writes nothing, shows the
# planned before/after balance) -> production confirmation -> commit -> show the
# new balance. Retries are OFF (Cloud Run never auto-retries a failed task), but
# a run reported as failed can still have committed the grant (e.g. a post-commit
# error or timeout): always verify the balance and audit log before re-running,
# because every run mints a new credit pack.
#
# Prerequisites (see scripts/database/README.md and lib/admin-job.sh): operator
# IAM roles, plus migration 065 (credits_granted_promotion audit event) live in
# prod; otherwise the grant fails with a check violation.

set -euo pipefail

source "$(dirname "$0")/lib/admin-job.sh"

usage() {
    echo "Usage: $0 <user-email> <amount> <reason> [granted-by]"
    echo ""
    echo "Example:"
    echo "  $0 owner@example.com 500 \"Testing PR #452 (promotional credit grant)\""
}

# ----- Argument validation -----
EMAIL="${1:-}"
AMOUNT="${2:-}"
REASON="${3:-}"
GRANTED_BY="${4:-}"

if [ -z "$EMAIL" ] || [ -z "$AMOUNT" ] || [ -z "$REASON" ]; then
    print_error "user-email, amount, and reason are all required"
    usage
    exit 1
fi

if [[ "$EMAIL" != *@*.* ]]; then
    print_error "user-email does not look like an email address: $EMAIL"
    exit 1
fi

if ! [[ "$AMOUNT" =~ ^[1-9][0-9]*$ ]]; then
    print_error "amount must be a positive integer: $AMOUNT"
    exit 1
fi

admin_job_reject_pipes "$EMAIL" "$REASON" "$GRANTED_BY"

# ----- Authenticate / identify operator -----
admin_job_require_account

# Default granted-by to the operator's gcloud account, then $USER.
if [ -z "$GRANTED_BY" ]; then
    GRANTED_BY="${ADMIN_JOB_ACCOUNT:-${USER:-grant-credits-script}}"
fi

# ----- 1. Deploy / refresh the job -----
admin_job_deploy

# ----- 2. Dry-run preview (writes nothing) -----
echo ""
print_info "Previewing the grant (dry-run - nothing is written)..."
if ! admin_job_run abort \
    'exec bun run scripts/admin-grant-credits.ts --email "$A1" --amount "$A2" --granted-by "$A3" --reason "$A4"' \
    "$EMAIL" "$AMOUNT" "$GRANTED_BY" "$REASON"; then
    print_error "Dry-run preview failed (see output above). Aborting - nothing was written."
    exit 1
fi

# ----- 3. Production confirmation -----
echo ""
print_info "⚠️  PRODUCTION DATABASE - about to grant promotional credits:"
echo "  User:       $EMAIL"
echo "  Amount:     +$AMOUNT credit(s)"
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
print_info "Committing the grant on production..."
if admin_job_run warn \
    'exec bun run scripts/admin-grant-credits.ts --email "$A1" --amount "$A2" --granted-by "$A3" --reason "$A4" --execute' \
    "$EMAIL" "$AMOUNT" "$GRANTED_BY" "$REASON"; then
    echo ""
    print_success "Grant committed. The new balance is shown in the output above."
    print_info "If the user has the app open, their balance refreshes on next load (the SSE push is best-effort and off for this job)."
else
    print_error "Grant execution failed (see output above). Verify the user's balance and audit log before retrying - retries are OFF to avoid a double grant."
    exit 1
fi
