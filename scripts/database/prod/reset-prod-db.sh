#!/bin/bash

# Reset Production Cloud SQL Database
# This script DROPS and RECREATES the production database, then runs all migrations
# WARNING: This will DELETE ALL DATA in the PRODUCTION database
#
# EXTREME CAUTION: This script operates on PRODUCTION data
# Only use this when you intentionally want to destroy all production data
#
# Usage: ./reset-prod-db.sh

set -euo pipefail

# Configuration
PROJECT_ID="your-firebase-app"
INSTANCE_ID="your-app-prod"
DATABASE_NAME="my-eb-app"
REGION="us-central1"
DB_USER="backend-app"
PROXY_PORT=5433  # Use different port than local dev

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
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

log_danger() {
    echo -e "${MAGENTA}[DANGER]${NC} $1"
}

# Check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Load password from macOS keychain
load_password_from_keychain() {
    if ! command_exists security; then
        log_error "macOS security command not available"
        return 1
    fi

    log_info "Loading password from keychain..."
    DB_PASSWORD=$(security find-generic-password -w -a "$USER" -s "DATABASE_PASSWORD" 2>/dev/null || echo "")

    if [ -z "$DB_PASSWORD" ]; then
        log_error "Password 'DATABASE_PASSWORD' not found in keychain"
        echo ""
        echo "To add the password to keychain, run:"
        echo "  security add-generic-password -a \"$USER\" -s \"DATABASE_PASSWORD\" -w"
        return 1
    fi

    log_success "Password loaded from keychain"
    return 0
}

# Check prerequisites
check_prerequisites() {
    log_info "Checking prerequisites..."

    if ! command_exists gcloud; then
        log_error "gcloud CLI is not installed"
        echo "Install from: https://cloud.google.com/sdk/docs/install"
        exit 1
    fi

    if ! command_exists cloud-sql-proxy; then
        log_error "cloud-sql-proxy is not installed"
        echo "Install with: brew install cloud-sql-proxy"
        exit 1
    fi

    if ! command_exists psql; then
        log_error "psql is not installed"
        echo "Install with: brew install postgresql"
        exit 1
    fi

    log_success "All prerequisites installed"
}

# Check and refresh gcloud authentication
check_gcloud_auth() {
    log_info "Checking gcloud authentication..."

    # Set the project
    gcloud config set project "$PROJECT_ID" >/dev/null 2>&1

    # Try to use gcloud to test if auth is valid
    if gcloud projects describe "$PROJECT_ID" >/dev/null 2>&1; then
        log_success "Authentication is valid"
        return 0
    fi

    log_warning "Authentication tokens expired or invalid"
    log_info "Refreshing authentication tokens..."
    log_info "Running: gcloud auth login"

    # Run interactive login for regular credentials (needed for gcloud sql commands)
    if gcloud auth login; then
        log_success "Authentication successful"

        # Also set up application default credentials for Cloud SQL Proxy
        log_info "Setting up application default credentials..."
        if gcloud auth application-default login; then
            log_success "Application default credentials configured"
            return 0
        else
            log_warning "Application default credentials failed, but regular auth succeeded"
            log_info "Cloud SQL Proxy may still work with regular credentials"
            return 0
        fi
    else
        log_error "Failed to authenticate with gcloud"
        echo ""
        echo "Please run manually:"
        echo "  gcloud auth login"
        echo "  gcloud config set project $PROJECT_ID"
        return 1
    fi
}

# Verify instance exists
verify_instance() {
    log_info "Verifying Cloud SQL instance '$INSTANCE_ID' exists..."

    if ! gcloud sql instances describe "$INSTANCE_ID" --project="$PROJECT_ID" >/dev/null 2>&1; then
        log_error "Cloud SQL instance '$INSTANCE_ID' not found in project '$PROJECT_ID'"
        exit 1
    fi

    # Get and display instance details
    INSTANCE_VERSION=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(databaseVersion)")
    INSTANCE_REGION=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(region)")

    log_success "Instance found: $INSTANCE_VERSION in $INSTANCE_REGION"
}

# Start Cloud SQL Proxy
start_proxy() {
    log_info "Starting Cloud SQL Proxy on port $PROXY_PORT..."

    # Kill any existing proxy on this port
    if lsof -ti:$PROXY_PORT >/dev/null 2>&1; then
        log_warning "Port $PROXY_PORT is in use, killing existing process..."
        lsof -ti:$PROXY_PORT | xargs kill -9 || true
        sleep 2
    fi

    # Get connection name
    CONNECTION_NAME=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(connectionName)")

    log_info "Connection name: $CONNECTION_NAME"

    # Start proxy in background
    cloud-sql-proxy --port $PROXY_PORT "$CONNECTION_NAME" > /tmp/cloud-sql-proxy.log 2>&1 &
    PROXY_PID=$!

    # Wait for proxy to be ready
    log_info "Waiting for proxy to be ready..."
    for i in {1..30}; do
        if nc -z localhost $PROXY_PORT 2>/dev/null; then
            log_success "Cloud SQL Proxy is ready (PID: $PROXY_PID)"
            return 0
        fi
        sleep 1
    done

    log_error "Cloud SQL Proxy failed to start"
    cat /tmp/cloud-sql-proxy.log
    return 1
}

# Stop Cloud SQL Proxy
stop_proxy() {
    if [ -n "${PROXY_PID:-}" ]; then
        log_info "Stopping Cloud SQL Proxy (PID: $PROXY_PID)..."
        kill "$PROXY_PID" 2>/dev/null || true
    fi

    # Also kill any other proxies on this port
    if lsof -ti:$PROXY_PORT >/dev/null 2>&1; then
        lsof -ti:$PROXY_PORT | xargs kill -9 || true
    fi
}

# Test database connection
test_connection() {
    log_info "Testing database connection..."
    log_info "Connecting to: localhost:$PROXY_PORT as user '$DB_USER' to database 'postgres'"

    export PGPASSWORD="$DB_PASSWORD"

    # Capture the error output
    ERROR_OUTPUT=$(psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d postgres -c '\conninfo' 2>&1)
    EXIT_CODE=$?

    if [ $EXIT_CODE -eq 0 ]; then
        log_success "Database connection successful"
        echo "$ERROR_OUTPUT"
        unset PGPASSWORD
        return 0
    else
        log_error "Failed to connect to database"
        echo ""
        echo "Error details:"
        echo "$ERROR_OUTPUT"
        echo ""
        log_info "Debugging tips:"
        echo "  1. Verify password in keychain: security find-generic-password -a '$USER' -s 'DATABASE_PASSWORD'"
        echo "  2. Check proxy logs: cat /tmp/cloud-sql-proxy.log"
        echo "  3. Test connection manually: psql -h localhost -p $PROXY_PORT -U $DB_USER -d postgres"
        unset PGPASSWORD
        return 1
    fi
}

# Drop and recreate database
drop_and_recreate_database() {
    log_danger "Dropping and recreating database '$DATABASE_NAME'..."

    export PGPASSWORD="$DB_PASSWORD"

    # Connect to postgres database to drop the target database
    log_info "Dropping database..."
    psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 <<SQL
-- Terminate all connections to the database
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = '$DATABASE_NAME' AND pid <> pg_backend_pid();

-- Drop the database
DROP DATABASE IF EXISTS "$DATABASE_NAME";
SQL

    log_info "Creating database..."
    psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 <<SQL
CREATE DATABASE "$DATABASE_NAME";
SQL

    unset PGPASSWORD
    log_success "Database recreated"
}

# Run migrations
run_migrations() {
    log_info "Running database migrations..."

    # Get script directory
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    MIGRATIONS_DIR="$SCRIPT_DIR/../../../apps/backend/migrations"

    if [ ! -d "$MIGRATIONS_DIR" ]; then
        log_error "Migrations directory not found: $MIGRATIONS_DIR"
        return 1
    fi

    export PGPASSWORD="$DB_PASSWORD"

    # Create migrations tracking table
    log_info "Creating migrations tracking table..."
    psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
CREATE TABLE IF NOT EXISTS migrations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

    # Count total migrations
    TOTAL_MIGRATIONS=$(ls -1 "$MIGRATIONS_DIR"/*.sql 2>/dev/null | wc -l)
    CURRENT=0

    # Run each migration file in order
    for migration in "$MIGRATIONS_DIR"/*.sql; do
        if [ -f "$migration" ]; then
            filename=$(basename "$migration")
            CURRENT=$((CURRENT + 1))
            log_info "Running migration [$CURRENT/$TOTAL_MIGRATIONS]: $filename"

            # Run migration and record it in a transaction
            # If migration fails, the record won't be inserted
            psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d "$DATABASE_NAME" -v ON_ERROR_STOP=1 <<SQL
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
                unset PGPASSWORD
                return 1
            fi
        fi
    done

    # Show summary
    log_success "All $TOTAL_MIGRATIONS migrations completed successfully"

    # Display migration history (before unsetting password)
    log_info "Migration history:"
    psql -h localhost -p $PROXY_PORT -U "$DB_USER" -d "$DATABASE_NAME" -c "SELECT id, name, executed_at FROM migrations ORDER BY id;"

    unset PGPASSWORD
}

# Safety confirmation
confirm_action() {
    echo ""
    echo "=========================================="
    log_danger "!!! PRODUCTION DATABASE RESET !!!"
    echo "=========================================="
    echo ""
    echo "Target Database:"
    echo "  Project:  $PROJECT_ID"
    echo "  Instance: $INSTANCE_ID"
    echo "  Database: $DATABASE_NAME"
    echo "  User:     $DB_USER"
    echo ""
    log_danger "The database will be DROPPED and RECREATED"
    echo "This will completely destroy and rebuild the database from migrations"
    echo ""
    log_warning "THIS WILL DELETE ALL PRODUCTION DATA"
    log_warning "THIS ACTION CANNOT BE UNDONE"
    echo ""

    # First confirmation
    read -p "Are you absolutely sure you want to reset PRODUCTION? (yes/no): " -r
    echo
    if [[ ! $REPLY =~ ^[Yy][Ee][Ss]$ ]]; then
        log_info "Reset cancelled"
        exit 0
    fi

    # Second confirmation - type database name
    echo ""
    log_warning "To confirm, type the EXACT database name: $DATABASE_NAME"
    read -p "Database name: " -r
    echo
    if [ "$REPLY" != "$DATABASE_NAME" ]; then
        log_error "Database name does not match. Reset cancelled."
        exit 0
    fi

    # Third confirmation - are you REALLY sure?
    echo ""
    log_danger "FINAL WARNING: All production data will be permanently deleted!"
    read -p "Type 'DELETE ALL DATA' to proceed: " -r
    echo
    if [ "$REPLY" != "DELETE ALL DATA" ]; then
        log_error "Confirmation failed. Reset cancelled."
        exit 0
    fi

    log_info "Confirmations received. Proceeding with reset..."
}

# Cleanup function
cleanup() {
    stop_proxy
}

# Set up trap to ensure cleanup on exit
trap cleanup EXIT

# Main execution
main() {
    echo "=========================================="
    echo "   Production Database Reset"
    echo "=========================================="
    echo ""

    # Check prerequisites
    check_prerequisites

    # Check and refresh authentication
    if ! check_gcloud_auth; then
        exit 1
    fi

    # Load password
    if ! load_password_from_keychain; then
        exit 1
    fi

    # Verify instance exists
    verify_instance

    # Get confirmation BEFORE starting proxy
    confirm_action

    # Start proxy
    if ! start_proxy; then
        log_error "Failed to start Cloud SQL Proxy"
        exit 1
    fi

    # Test connection
    if ! test_connection; then
        log_error "Failed to connect to database"
        exit 1
    fi

    # Drop and recreate database
    drop_and_recreate_database

    # Run migrations
    run_migrations

    echo ""
    echo "=========================================="
    log_success "Production database reset completed!"
    echo "=========================================="
    echo ""
    echo "Database Details:"
    echo "  Host:     localhost:$PROXY_PORT (via Cloud SQL Proxy)"
    echo "  Database: $DATABASE_NAME"
    echo "  User:     $DB_USER"
    echo "  Instance: $INSTANCE_ID"
    echo ""
    echo "The Cloud SQL Proxy will be stopped automatically."
    echo ""
}

# Run main function
main
