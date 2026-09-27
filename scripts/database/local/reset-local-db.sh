#!/bin/bash

# Reset Local PostgreSQL Database
# This script DROPS and recreates the local database, then runs all migrations
# WARNING: This will DELETE ALL DATA in the local database

set -euo pipefail

# Configuration
DATABASE_NAME="${1:-my_eb_app_dev}"  # First argument or default to my_eb_app_dev
DATABASE_USER="${USER}"  # Use current system user
# PostgreSQL tools (psql, createdb, etc.) must be on PATH
# See getting-started.md for Homebrew PostgreSQL 18 setup
# Connect over TCP: the local Docker Postgres 18 server has no Unix socket
# (D-145), and every tool below (pg_isready, psql, createdb) reads PGHOST.
export PGHOST="${PGHOST:-localhost}"

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Helper functions
log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check if PostgreSQL is running
check_postgres_running() {
    if ! pg_isready -q 2>/dev/null; then
        log_error "PostgreSQL is not accepting connections on $PGHOST:${PGPORT:-5432}"
        echo "Please start your local Postgres 18 server."
        exit 1
    fi
}

# Drop database if exists
drop_database() {
    log_warning "Dropping database '$DATABASE_NAME' if it exists..."
    dropdb --if-exists -U "$DATABASE_USER" "$DATABASE_NAME"
    log_success "Database dropped"
}

# Create database
create_database() {
    log_info "Creating database '$DATABASE_NAME'..."
    createdb -U "$DATABASE_USER" "$DATABASE_NAME"
    log_success "Database created"
}

# Set up roles to mirror production (db_owner, db_app)
setup_roles() {
    log_info "Setting up database roles (db_owner, db_app)..."
    psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
-- Create db_owner role if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
    RAISE NOTICE 'Created db_owner role';
  END IF;
END \$\$;

-- Create db_app role if not exists
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
    RAISE NOTICE 'Created db_app role';
  END IF;
END \$\$;

-- Grant db_owner to current user so migrations can ALTER db_owner-owned objects
GRANT db_owner TO "$DATABASE_USER";

-- Grant db_app to current user so local dev/test can access data
GRANT db_app TO "$DATABASE_USER";

-- Grant schema permissions
GRANT ALL ON SCHEMA public TO db_owner;
GRANT USAGE ON SCHEMA public TO db_app;

-- Set default privileges: when db_owner creates objects, db_app gets CRUD
ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO db_app;

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO db_app;

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO db_app;
SQL

    if [ $? -eq 0 ]; then
        log_success "Database roles configured"
    else
        log_error "Failed to set up database roles"
        exit 1
    fi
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
    psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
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
            log_info "Running migration [$CURRENT/$TOTAL_MIGRATIONS]: $filename"

            # Run migration and record it in a transaction
            # If migration fails, the record won't be inserted
            psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
BEGIN;

-- Run the migration
\i $migration

-- Record that this migration was executed
INSERT INTO migrations (name) VALUES ('$filename');

COMMIT;
SQL

            if [ $? -eq 0 ]; then
                log_success "Migration $filename completed and recorded"
            else
                log_error "Migration $filename failed"
                echo "You can check the error by running:"
                echo "psql -U $DATABASE_USER -d $DATABASE_NAME -f $migration"
                exit 1
            fi
        fi
    done

    # Show summary
    log_success "All $TOTAL_MIGRATIONS migrations completed successfully"

    # Display migration history
    log_info "Migration history:"
    psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -c "SELECT id, name, executed_at FROM migrations ORDER BY id;"
}

# Fix ownership of all objects to db_owner (mirrors production)
fix_ownership() {
    log_info "Fixing ownership of all objects to db_owner..."

    psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
-- Transfer ownership of all tables to db_owner
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner != 'db_owner'
    LOOP
        EXECUTE 'ALTER TABLE public.' || quote_ident(r.tablename) || ' OWNER TO db_owner';
    END LOOP;
END \$\$;

-- Transfer ownership of all views to db_owner
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT viewname FROM pg_views WHERE schemaname = 'public' AND viewowner != 'db_owner'
    LOOP
        EXECUTE 'ALTER VIEW public.' || quote_ident(r.viewname) || ' OWNER TO db_owner';
    END LOOP;
END \$\$;

-- Transfer ownership of all sequences to db_owner
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' AND sequenceowner != 'db_owner'
    LOOP
        EXECUTE 'ALTER SEQUENCE public.' || quote_ident(r.sequencename) || ' OWNER TO db_owner';
    END LOOP;
END \$\$;

-- Transfer ownership of all functions to db_owner
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args
             FROM pg_proc p
             JOIN pg_namespace n ON p.pronamespace = n.oid
             JOIN pg_roles ro ON p.proowner = ro.oid
             WHERE n.nspname = 'public' AND ro.rolname != 'db_owner'
    LOOP
        EXECUTE 'ALTER FUNCTION public.' || quote_ident(r.proname) || '(' || r.args || ') OWNER TO db_owner';
    END LOOP;
END \$\$;

-- Grant CRUD permissions on all tables to db_app
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.' || quote_ident(r.tablename) || ' TO db_app';
    END LOOP;
END \$\$;

-- Grant SELECT on all views to db_app
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT viewname FROM pg_views WHERE schemaname = 'public'
    LOOP
        EXECUTE 'GRANT SELECT ON public.' || quote_ident(r.viewname) || ' TO db_app';
    END LOOP;
END \$\$;

-- Grant USAGE, SELECT on all sequences to db_app
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'
    LOOP
        EXECUTE 'GRANT USAGE, SELECT ON public.' || quote_ident(r.sequencename) || ' TO db_app';
    END LOOP;
END \$\$;

-- Grant EXECUTE on all functions to db_app
DO \$\$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args
             FROM pg_proc p
             JOIN pg_namespace n ON p.pronamespace = n.oid
             WHERE n.nspname = 'public'
    LOOP
        EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || quote_ident(r.proname) || '(' || r.args || ') TO db_app';
    END LOOP;
END \$\$;
SQL

    if [ $? -eq 0 ]; then
        log_success "Ownership and permissions fixed"
    else
        log_error "Failed to fix ownership"
        exit 1
    fi
}

# Run seed scripts (local development data)
run_seeds() {
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    SEEDS_DIR="$SCRIPT_DIR/../../../apps/backend/migrations/local/seed"

    if [ ! -d "$SEEDS_DIR" ]; then
        log_info "No seeds directory found, skipping seed data"
        return 0
    fi

    # Count seed files. Use find, not an ls glob: with no matches the glob
    # makes ls fail, and under set -euo pipefail that kills the whole script
    # before the zero-count branch below can run. find exits 0 either way.
    SEED_COUNT=$(find "$SEEDS_DIR" -maxdepth 1 -name '*.sql' -type f | wc -l | xargs)

    if [ "$SEED_COUNT" -eq 0 ]; then
        log_info "No seed files found, skipping seed data"
        return 0
    fi

    log_info "Running $SEED_COUNT seed script(s) for local development..."

    for seed in "$SEEDS_DIR"/*.sql; do
        if [ -f "$seed" ]; then
            filename=$(basename "$seed")
            log_info "Running seed: $filename"

            psql -U "$DATABASE_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 -f "$seed"

            if [ $? -eq 0 ]; then
                log_success "Seed $filename completed"
            else
                log_warning "Seed $filename failed (continuing anyway)"
            fi
        fi
    done

    log_success "Seed scripts completed"
}

# Main execution
main() {
    echo "=========================================="
    echo "   Reset Local PostgreSQL Database"
    echo "=========================================="
    echo ""
    log_warning "This will DELETE ALL DATA in '$DATABASE_NAME'"
    echo ""

    # Check if running
    check_postgres_running

    # Drop and recreate
    drop_database
    create_database

    # Set up roles to mirror production
    setup_roles

    # Run migrations
    run_migrations

    # Fix ownership to mirror production (all objects owned by db_owner)
    fix_ownership

    # Run seed scripts for local development data
    run_seeds

    echo ""
    echo "=========================================="
    log_success "Database reset completed!"
    echo "=========================================="
    echo ""
    echo "Database Details:"
    echo "  Host:     localhost"
    echo "  Port:     5432"
    echo "  Database: $DATABASE_NAME"
    echo "  User:     $DATABASE_USER"
    echo ""
    echo "Connection String:"
    echo "  postgresql://localhost:5432/$DATABASE_NAME"
    echo ""
}

# Run main function
main "$@"
