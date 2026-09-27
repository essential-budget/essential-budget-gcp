#!/bin/bash

# Reset E2E Test PostgreSQL Database
# This script DROPS and recreates the E2E test database, then runs all migrations
# Used by Playwright E2E tests to ensure a clean database state
#
# Works in both:
# - Local development (macOS with Homebrew PostgreSQL)
# - CI environment (GitHub Actions with PostgreSQL service container)

set -euo pipefail

# Configuration
# Defaults to the Playwright E2E database, but integration harnesses can reuse
# this safer reset path with an isolated database name.
DATABASE_NAME="${E2E_DATABASE_NAME:-${1:-my_eb_app_e2e}}"

# Detect CI environment and configure accordingly
if [ -n "${CI:-}" ]; then
    # CI environment (GitHub Actions)
    DATABASE_USER="${PGUSER:-postgres}"
    DATABASE_HOST="${PGHOST:-localhost}"
    DATABASE_PASSWORD="${PGPASSWORD:-postgres}"
    export PGPASSWORD="$DATABASE_PASSWORD"

    # Use system PostgreSQL commands (available on Ubuntu runners)
    PG_ISREADY="pg_isready"
    DROPDB="dropdb"
    CREATEDB="createdb"
    PSQL="psql"
else
    # Local development (macOS with Homebrew PostgreSQL)
    DATABASE_USER="${USER}"
    DATABASE_HOST="localhost"

    # Use system PostgreSQL commands (Homebrew adds them to PATH)
    PG_ISREADY="pg_isready"
    DROPDB="dropdb"
    CREATEDB="createdb"
    PSQL="psql"
fi

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Helper functions
log_info() {
    echo -e "${BLUE}[E2E]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[E2E]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[E2E]${NC} $1"
}

log_error() {
    echo -e "${RED}[E2E]${NC} $1"
}

# Check if PostgreSQL is running
check_postgres_running() {
    if ! "$PG_ISREADY" -h "$DATABASE_HOST" -q 2>/dev/null; then
        log_error "PostgreSQL server is not running"
        if [ -z "${CI:-}" ]; then
            echo "Please start your local Postgres 18 server on $DATABASE_HOST:${PGPORT:-5432} and try again"
        fi
        exit 1
    fi
}

# Drop database if exists
drop_database() {
    log_warning "Dropping E2E database '$DATABASE_NAME' if it exists..."
    # Terminate any lingering connections first. Playwright reuses the dev
    # servers locally (reuseExistingServer), and a backend left holding the
    # connection pool open makes dropdb fail with "database is being accessed
    # by other users" - which, under `set -e`, aborts the whole test run on
    # the SECOND invocation. Kicking those backends off lets the drop succeed
    # every time; they reconnect to the freshly recreated database.
    "$PSQL" -h "$DATABASE_HOST" -U "$DATABASE_USER" -d postgres -q -c \
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DATABASE_NAME' AND pid <> pg_backend_pid();" \
        >/dev/null 2>&1 || true
    "$DROPDB" --if-exists -h "$DATABASE_HOST" -U "$DATABASE_USER" "$DATABASE_NAME"
    log_success "Database dropped"
}

# Create database
create_database() {
    log_info "Creating E2E database '$DATABASE_NAME'..."
    "$CREATEDB" -h "$DATABASE_HOST" -U "$DATABASE_USER" "$DATABASE_NAME"
    log_success "Database created"
}

# Set up database roles (same as local migrate script)
setup_roles() {
    log_info "Setting up database roles..."
    "$PSQL" -h "$DATABASE_HOST" -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -q <<SQL
-- Create db_owner if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
  END IF;
END \$\$;

-- Create db_app if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
  END IF;
END \$\$;

-- Ensure current user is member of db_owner
GRANT db_owner TO "$DATABASE_USER";

-- Grant db_app to current user so they inherit its permissions
GRANT db_app TO "$DATABASE_USER";
SQL
    log_success "Database roles configured"
}

# Flush the local redis used by the dev/e2e backend (best-effort)
flush_redis() {
    if docker exec my-eb-app-redis redis-cli FLUSHALL > /dev/null 2>&1; then
        log_info "Flushed redis (rate-limit counters reset)"
    else
        log_warning "Could not flush redis (container not running?); rate-limit counters may carry over"
    fi
}

# Grant all permissions to current user and db_owner for E2E testing
grant_permissions() {
    log_info "Granting permissions to current user and db_owner..."
    "$PSQL" -h "$DATABASE_HOST" -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -q <<SQL
-- Grant all permissions on all tables to current user for E2E testing
-- This includes regular tables AND materialized views
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "$DATABASE_USER";
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "$DATABASE_USER";
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "$DATABASE_USER";

-- CRITICAL: Grant permissions to db_owner as well
-- Views owned by db_owner (like v_users) need to access underlying tables
-- Without this, queries through views fail with "permission denied"
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO db_owner;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO db_owner;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO db_owner;

-- Also grant default privileges for any new objects
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO "$DATABASE_USER";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO "$DATABASE_USER";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO "$DATABASE_USER";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO db_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO db_owner;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO db_owner;

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "$DATABASE_USER";
GRANT CREATE ON SCHEMA public TO "$DATABASE_USER";
GRANT USAGE ON SCHEMA public TO db_owner;
GRANT CREATE ON SCHEMA public TO db_owner;
SQL
    log_success "Permissions granted"
}

# Run migrations
run_migrations() {
    log_info "Running database migrations..."

    # Get script directory
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    MIGRATIONS_DIR="$SCRIPT_DIR/../../../apps/backend/migrations"

    if [ ! -d "$MIGRATIONS_DIR" ]; then
        log_error "Migrations directory not found: $MIGRATIONS_DIR"
        exit 1
    fi

    # Create migrations tracking table
    log_info "Creating migrations tracking table..."
    "$PSQL" -h "$DATABASE_HOST" -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

    if [ $? -ne 0 ]; then
        log_error "Failed to create migrations tracking table"
        exit 1
    fi

    # Count total migrations
    TOTAL_MIGRATIONS=$(ls -1 "$MIGRATIONS_DIR"/*.sql 2>/dev/null | wc -l | xargs)
    CURRENT=0

    # Run each migration file in order
    for migration in "$MIGRATIONS_DIR"/*.sql; do
        if [ -f "$migration" ]; then
            filename=$(basename "$migration")
            CURRENT=$((CURRENT + 1))

            # Only show progress every 10 migrations or for first/last
            if [ $CURRENT -eq 1 ] || [ $CURRENT -eq $TOTAL_MIGRATIONS ] || [ $((CURRENT % 10)) -eq 0 ]; then
                log_info "Running migration [$CURRENT/$TOTAL_MIGRATIONS]: $filename"
            fi

            # Run migration and record it in a transaction
            "$PSQL" -h "$DATABASE_HOST" -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -q <<SQL
BEGIN;
\i $migration
INSERT INTO migrations (name) VALUES ('$filename');
COMMIT;
SQL

            if [ $? -ne 0 ]; then
                log_error "Migration $filename failed"
                exit 1
            fi
        fi
    done

    log_success "All $TOTAL_MIGRATIONS migrations completed"
}

# Main execution
main() {
    echo ""
    log_info "Resetting E2E Test Database..."
    echo ""

    # Check if running
    check_postgres_running

    # Drop and recreate
    drop_database
    create_database

    # Set up roles before running migrations
    setup_roles

    # Run migrations
    run_migrations

    # Grant all permissions to current user for E2E testing
    grant_permissions

    # Flush redis so rate-limit counters (receipt uploads, retries) start
    # fresh: they live outside Postgres and would otherwise accumulate
    # across local runs until specs hit daily caps
    flush_redis

    echo ""
    log_success "E2E database ready: $DATABASE_NAME"
    echo ""
}

# Run main function
main "$@"
