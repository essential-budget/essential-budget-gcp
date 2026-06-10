#!/bin/bash

# List all users with manually granted premium access (PRODUCTION, read-only).
#
# Runs apps/backend/scripts/admin-premium.ts via the shared backend-admin
# Cloud Run Job (see lib/admin-job.sh): in-VPC, Cloud SQL Auth socket with
# passwordless IAM auth, prod public IP NEVER enabled.
#
# Usage:
#   ./scripts/database/prod/list-premium.sh

set -euo pipefail

source "$(dirname "$0")/lib/admin-job.sh"

# ----- Authenticate / identify operator -----
admin_job_require_account

# ----- 1. Deploy / refresh the job -----
admin_job_deploy

# ----- 2. List (read-only, no confirmation needed) -----
echo ""
print_info "Listing users with manual premium access..."
if ! admin_job_run abort \
    'exec bun run scripts/admin-premium.ts list'; then
    print_error "Listing failed (see output above)."
    exit 1
fi
