#!/bin/bash

# Shared Cloud Run Job mechanics for PRODUCTION admin scripts.
#
# Every prod admin wrapper (grant-credits.sh, grant-premium.sh,
# revoke-premium.sh, list-premium.sh) runs a script from
# apps/backend/scripts/ as the single 'backend-admin' Cloud Run Job INSIDE the
# VPC, exactly how database migrations run (the db-migrate job in
# .github/workflows/deploy-backend.yml). The production database is reached
# through the Cloud SQL Auth socket with passwordless IAM auth, so the prod
# public IP is NEVER enabled and there is no cleanup trap to depend on.
#
# Source this from a wrapper running under `set -euo pipefail`, then call:
#   admin_job_reject_pipes VALUE...   - refuse values containing '|' (arg delimiter)
#   admin_job_require_account         - resolve the gcloud account into ADMIN_JOB_ACCOUNT
#   admin_job_deploy                  - create/refresh the job (idempotent)
#   admin_job_run <abort|warn> SCRIPT [ARGS...]
#       Runs `bun run SCRIPT ARGS...` as one job execution, then prints that
#       execution's output from Cloud Logging. <abort|warn> picks the behavior
#       when the output cannot be displayed: 'abort' returns non-zero (use for
#       previews and read-only commands, so nobody confirms blind), 'warn'
#       prints the Cloud Console URL and keeps the task's exit code (use for
#       commits, where the task result matters more than the log fetch).
#
# Operator prerequisites (confirm once, see scripts/database/README.md):
#   - Authenticated gcloud account with, ON THE PROJECT: roles/run.developer
#     (deploy + execute the job) and roles/logging.viewer (read the job's output);
#     plus roles/iam.serviceAccountUser on the appspot service account.
#   - The appspot SA is a Cloud SQL IAM user in the db_app role (the live backend
#     authenticates as it, so this already holds).

# ----- Fixed infra (verified against .github/workflows/deploy-backend.yml) -----
ADMIN_JOB_PROJECT_ID="your-firebase-app"
ADMIN_JOB_REGION="us-central1"
ADMIN_JOB_NAME="backend-admin"
# Least-privilege runtime SA: maps to the db_app role (CRUD only), NOT the
# DDL-capable compute SA used by db-migrate.
ADMIN_JOB_SERVICE_ACCOUNT="your-firebase-app@appspot.gserviceaccount.com"
ADMIN_JOB_CLOUDSQL_INSTANCE="your-firebase-app:us-central1:your-app-prod"
# Passwordless IAM auth: the Postgres username is the SA email minus the
# .gserviceaccount.com suffix, URL-encoded (@ -> %40).
ADMIN_JOB_DATABASE_URL="postgresql://your-firebase-app%40appspot@/my-eb-app?host=/cloudsql/${ADMIN_JOB_CLOUDSQL_INSTANCE}"
# Backend image that contains apps/backend/scripts/ (the Dockerfile copies the
# whole tree). Override ADMIN_JOB_IMAGE to pin a specific :<sha>.
ADMIN_JOB_IMAGE="${ADMIN_JOB_IMAGE:-us-central1-docker.pkg.dev/your-firebase-app/cloud-run-source-deploy/backend:latest}"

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

# Values are interpolated into the gcloud --args string, which uses the '^|^'
# alternate delimiter (so values may contain commas and spaces). A literal '|'
# in ANY of them would split into extra argv tokens - e.g. a granted-by of
# 'me|--execute' would turn a dry-run preview into a real commit - so reject it.
admin_job_reject_pipes() {
    local value
    for value in "$@"; do
        if [[ "$value" == *"|"* ]]; then
            print_error "arguments must not contain a '|' character (it is used as the arg delimiter): $value"
            exit 1
        fi
    done
}

# Resolve the operator's gcloud account into ADMIN_JOB_ACCOUNT (logging in if
# needed). No `gcloud config set project`: every command passes --project
# explicitly, and silently rewriting the operator's global default is a trap.
admin_job_require_account() {
    ADMIN_JOB_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)" 2>/dev/null || true)
    if [ -z "$ADMIN_JOB_ACCOUNT" ]; then
        print_info "No active gcloud account found - launching sign-in..."
        gcloud auth login --quiet
        ADMIN_JOB_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)")
    fi
    if [ -z "$ADMIN_JOB_ACCOUNT" ]; then
        print_error "Could not determine an authenticated gcloud account"
        exit 1
    fi
    print_success "Using gcloud account: $ADMIN_JOB_ACCOUNT"
}

# Create or refresh the job (idempotent). Refreshing on every run is deliberate:
# it re-pins the image digest so the job always runs the current backend code.
# REDIS_DISABLED=1: this job has no Redis. Without it the backend's Redis client
# would retry localhost:6379 forever, flooding the log output the operator reads
# and stalling each run.
admin_job_deploy() {
    print_info "Ensuring the '$ADMIN_JOB_NAME' Cloud Run Job is up to date (in-VPC, appspot SA)..."
    gcloud run jobs deploy "$ADMIN_JOB_NAME" \
        --image "$ADMIN_JOB_IMAGE" \
        --region "$ADMIN_JOB_REGION" \
        --project "$ADMIN_JOB_PROJECT_ID" \
        --service-account "$ADMIN_JOB_SERVICE_ACCOUNT" \
        --set-cloudsql-instances "$ADMIN_JOB_CLOUDSQL_INSTANCE" \
        --network default \
        --subnet default \
        --vpc-egress private-ranges-only \
        --set-env-vars "DATABASE_URL=${ADMIN_JOB_DATABASE_URL},REDIS_DISABLED=1" \
        --command bun \
        --args "--version" \
        --max-retries 0 \
        --task-timeout 300 \
        --quiet
    print_success "Job ready."
}

# ----- Surface one execution's stdout from Cloud Logging -----
# A Cloud Run Job writes the script's stdout to Cloud Logging, not the terminal.
# `--wait` blocks until completion but does not stream those logs, and ingestion
# lags by a few seconds, so poll until output appears (up to ~30s). Returns
# non-zero if no output could be shown.
admin_job_show_logs() {
    local exec_name="$1"

    if [ -z "$exec_name" ]; then
        # The execute call failed before reporting an execution name. Fall back
        # to the job's newest execution (the list is ordered newest-first) for
        # debugging output only.
        exec_name=$(gcloud run jobs executions list \
            --job "$ADMIN_JOB_NAME" \
            --region "$ADMIN_JOB_REGION" \
            --project "$ADMIN_JOB_PROJECT_ID" \
            --limit 1 \
            --format="value(name)" 2>/dev/null || true)
    fi
    if [ -z "$exec_name" ]; then
        print_error "Could not locate the job execution."
        return 1
    fi

    local logs="" attempt
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        sleep 3
        logs=$(gcloud logging read \
            "resource.type=\"cloud_run_job\" AND resource.labels.job_name=\"${ADMIN_JOB_NAME}\" AND labels.\"run.googleapis.com/execution_name\"=\"${exec_name}\"" \
            --project "$ADMIN_JOB_PROJECT_ID" \
            --limit 200 \
            --order asc \
            --format="value(textPayload)" 2>/dev/null || true)
        if [ -n "$logs" ]; then
            break
        fi
    done

    if [ -z "$logs" ]; then
        print_error "No output appeared in Cloud Logging after ~30s for execution: $exec_name"
        return 1
    fi

    echo ""
    print_debug "Output from execution: $exec_name"
    echo "────────────────────────────────────────"
    echo "$logs"
    echo "────────────────────────────────────────"
}

# ----- Run one job execution. Returns the task exit code. -----
admin_job_run() {
    local on_missing_logs="$1" # 'abort' or 'warn' (see header)
    shift
    # gcloud splits --args on commas by default. Use the '^|^' alternate
    # delimiter so values can contain commas/spaces (a '|' in any value must be
    # rejected via admin_job_reject_pipes). The image's ENTRYPOINT is overridden
    # by the job's --command bun; these --args become bun's arguments.
    local args="^|^run" token
    for token in "$@"; do
        args="${args}|${token}"
    done

    # Capture the execution name from the execute call itself (NOT "the job's
    # newest execution", which under concurrent runs can be someone else's).
    # --format=value(name) prints it on stdout; progress goes to stderr.
    local rc=0 exec_name
    exec_name=$(gcloud run jobs execute "$ADMIN_JOB_NAME" \
        --region "$ADMIN_JOB_REGION" \
        --project "$ADMIN_JOB_PROJECT_ID" \
        --args "$args" \
        --wait \
        --quiet \
        --format="value(name)") || rc=$?

    if ! admin_job_show_logs "$exec_name"; then
        if [ "$on_missing_logs" = "abort" ]; then
            print_error "The job output could not be displayed - aborting."
            return 1
        fi
        print_info "View the output here: https://console.cloud.google.com/run/jobs/details/${ADMIN_JOB_REGION}/${ADMIN_JOB_NAME}/executions?project=${ADMIN_JOB_PROJECT_ID}"
    fi
    return $rc
}
