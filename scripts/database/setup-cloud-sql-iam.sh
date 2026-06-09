#!/bin/bash

# Cloud SQL IAM Authentication Bootstrap (one-time per environment)
#
# Configures passwordless IAM database authentication for an environment so
# that the backend service, the db-migrate Cloud Run Job, and the backend-admin
# Cloud Run Job can all reach Cloud SQL through the in-VPC auth socket. Run it
# once when standing up a NEW environment (e.g. a future test/staging project);
# production has already been bootstrapped.
#
# What it does:
#   1. Grants roles/cloudsql.client to the runtime SA (backend + backend-admin
#      job) and the migration SA (db-migrate job).
#   2. Creates Cloud SQL IAM database users for both service accounts.
#   3. Generates the role-model bootstrap SQL (db_owner / db_app, schema
#      grants, role memberships) for you to run ONCE in Cloud SQL Studio as
#      the postgres user.
#
# It never connects to the database itself: no public IP, no local proxy
# (policy: the Cloud SQL public IP is never enabled). The SQL runs via Cloud
# SQL Studio in the console, which works over the Admin API.
#
# After this bootstrap, deploying the backend applies all migrations via the
# db-migrate job; the migrations carry their own GRANT ... TO db_app
# statements, so no per-table grants belong here.
#
# Usage (production values are the defaults):
#   ./scripts/database/setup-cloud-sql-iam.sh
#
#   # Future test/staging environment:
#   PROJECT_ID=my-your-firebase-app-staging INSTANCE_ID=my-your-firebase-app-staging \
#   DATABASE_NAME=my-eb-app REGION=us-central1 \
#     ./scripts/database/setup-cloud-sql-iam.sh
#
# See scripts/database/README.md and docs/core-platform/deployment/cloud-sql-setup.md.

set -euo pipefail

# ----- Environment configuration (override via env vars for new environments) -----
PROJECT_ID="${PROJECT_ID:-your-firebase-app}"
INSTANCE_ID="${INSTANCE_ID:-your-app-prod}"
DATABASE_NAME="${DATABASE_NAME:-my-eb-app}"
REGION="${REGION:-us-central1}"

# The App Engine default SA (the backend service and backend-admin job run as it).
RUNTIME_SA="${RUNTIME_SA:-${PROJECT_ID}@appspot.gserviceaccount.com}"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m'

print_error()   { echo -e "${RED}Error: $1${NC}" >&2; }
print_success() { echo -e "${GREEN}✓ $1${NC}"; }
print_info()    { echo -e "${YELLOW}ℹ $1${NC}"; }
print_step()    { echo -e "${BLUE}$1${NC}"; }

# The Compute Engine default SA (the db-migrate job runs as it). Its name
# embeds the project NUMBER, so derive it unless overridden.
if [ -z "${MIGRATION_SA:-}" ]; then
    PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format="value(projectNumber)")
    if [ -z "$PROJECT_NUMBER" ]; then
        print_error "Could not resolve the project number for $PROJECT_ID"
        exit 1
    fi
    MIGRATION_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
fi

# IAM database usernames are the SA emails minus the .gserviceaccount.com suffix.
RUNTIME_DB_USER="${RUNTIME_SA%.gserviceaccount.com}"
MIGRATION_DB_USER="${MIGRATION_SA%.gserviceaccount.com}"

echo ""
print_step "Cloud SQL IAM bootstrap for:"
echo "  Project:       $PROJECT_ID"
echo "  Instance:      $INSTANCE_ID ($REGION)"
echo "  Database:      $DATABASE_NAME"
echo "  Runtime SA:    $RUNTIME_SA  (db user: $RUNTIME_DB_USER)"
echo "  Migration SA:  $MIGRATION_SA  (db user: $MIGRATION_DB_USER)"
echo ""
read -p "Proceed? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    print_info "Cancelled - nothing was changed."
    exit 0
fi

# ----- Step 1: grant roles/cloudsql.client to both service accounts -----
echo ""
print_step "Step 1: Granting roles/cloudsql.client..."
for sa in "$RUNTIME_SA" "$MIGRATION_SA"; do
    gcloud projects add-iam-policy-binding "$PROJECT_ID" \
        --member="serviceAccount:${sa}" \
        --role="roles/cloudsql.client" \
        --condition=None \
        --quiet >/dev/null
    print_success "roles/cloudsql.client -> $sa"
done

# ----- Step 2: create the IAM database users (idempotent) -----
echo ""
print_step "Step 2: Creating Cloud SQL IAM database users..."
EXISTING_USERS=$(gcloud sql users list \
    --instance="$INSTANCE_ID" \
    --project="$PROJECT_ID" \
    --format="value(name)")
for db_user in "$RUNTIME_DB_USER" "$MIGRATION_DB_USER"; do
    if echo "$EXISTING_USERS" | grep -q "^${db_user}$"; then
        print_info "IAM database user already exists: $db_user"
    else
        gcloud sql users create "$db_user" \
            --instance="$INSTANCE_ID" \
            --project="$PROJECT_ID" \
            --type=CLOUD_IAM_SERVICE_ACCOUNT
        print_success "Created IAM database user: $db_user"
    fi
done
print_info "Human admins can be added the same way with --type=CLOUD_IAM_USER."

# ----- Step 3: emit the role-model bootstrap SQL -----
# db_owner owns all objects and runs DDL (migrations); db_app is the runtime
# CRUD role. Per-object grants come from the migrations themselves, so this
# only creates the roles, schema-level access, and the two memberships.
SQL_FILE=$(mktemp -t "cloud-sql-iam-bootstrap-${PROJECT_ID}")
cat > "$SQL_FILE" <<SQL
-- Cloud SQL IAM bootstrap for ${PROJECT_ID} / ${DATABASE_NAME}
-- Run ONCE as the postgres user, in database "${DATABASE_NAME}",
-- via Cloud SQL Studio (console > SQL > ${INSTANCE_ID} > Cloud SQL Studio).

-- Role model (see apps/backend/migrations/CLAUDE.md):
--   db_owner: owns objects, can CREATE/DROP/ALTER (migrations)
--   db_app:   runtime CRUD only
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
  END IF;
END \$\$;

DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
  END IF;
END \$\$;

-- Database and schema access (PostgreSQL 15+ no longer grants CREATE on
-- schema public by default).
GRANT CONNECT ON DATABASE "${DATABASE_NAME}" TO db_owner;
GRANT CONNECT ON DATABASE "${DATABASE_NAME}" TO db_app;
GRANT USAGE, CREATE ON SCHEMA public TO db_owner;
GRANT USAGE ON SCHEMA public TO db_app;

-- Memberships: the migration SA runs DDL as db_owner; the runtime SA gets
-- CRUD via db_app. Never grant table permissions directly to a service
-- account (migrations grant to db_app).
GRANT db_owner TO "${MIGRATION_DB_USER}";
GRANT db_app TO "${RUNTIME_DB_USER}";

-- Verify
\\du
SQL

echo ""
print_step "Step 3: Run the bootstrap SQL in Cloud SQL Studio"
echo ""
echo "Written to: $SQL_FILE"
echo "────────────────────────────────────────"
cat "$SQL_FILE"
echo "────────────────────────────────────────"
echo ""
print_info "Open Cloud SQL Studio (console > SQL > ${INSTANCE_ID} > Cloud SQL Studio),"
print_info "sign in as 'postgres' to database '${DATABASE_NAME}', and run the SQL above."
print_info "No public IP and no local proxy are needed (or allowed)."
echo ""
print_step "Next steps after the SQL has run:"
echo "  1. Deploy the backend: the deploy workflow creates and executes the"
echo "     db-migrate job, which applies all migrations (schema + db_app grants)."
echo "  2. Verify: gcloud run jobs executions list --job db-migrate --region $REGION --project $PROJECT_ID"
echo ""
print_success "gcloud bootstrap complete."
