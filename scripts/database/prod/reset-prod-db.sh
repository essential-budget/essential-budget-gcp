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

# Authenticate with Google Cloud
authenticate_gcloud() {
    log_info "Authenticating with Google Cloud..."
    log_info "Opening browser for sign-in..."

    if ! gcloud auth login --update-adc --quiet; then
        log_error "Failed to authenticate with gcloud"
        return 1
    fi

    # Set the project
    gcloud config set project "$PROJECT_ID" --quiet
    log_success "Authentication successful"

    return 0
}

# Get password from Secret Manager
get_password_from_secret_manager() {
    log_info "Verifying Secret Manager access..."

    if ! gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project="$PROJECT_ID" &>/dev/null; then
        log_error "Unable to access Secret Manager"
        echo "You may need to grant your account the 'Secret Manager Secret Accessor' role"
        return 1
    fi

    log_info "Retrieving password from Secret Manager..."
    DB_PASSWORD=$(gcloud secrets versions access latest --secret=DATABASE_PASSWORD --project="$PROJECT_ID")

    if [ -z "$DB_PASSWORD" ]; then
        log_error "Could not retrieve password from Secret Manager"
        return 1
    fi

    log_success "Password retrieved from Secret Manager"
    return 0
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

# Enable public IP temporarily
enable_public_ip() {
    log_info "Temporarily enabling public IP for migration..."

    gcloud sql instances patch "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --assign-ip \
        --quiet

    log_info "Waiting for public IP to be assigned (30 seconds)..."
    sleep 30

    log_success "Public IP enabled"
}

# Disable public IP for security
disable_public_ip() {
    log_info "Disabling public IP for security..."

    gcloud sql instances patch "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --no-assign-ip \
        --quiet 2>/dev/null || {
        log_warning "Failed to disable public IP - please disable manually!"
        return 1
    }

    # Verify public IP is actually disabled
    log_info "Verifying public IP is disabled..."
    sleep 2  # Give GCP a moment to apply the change

    PUBLIC_IP_ENABLED=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(settings.ipConfiguration.ipv4Enabled)" 2>/dev/null)

    if [ "$PUBLIC_IP_ENABLED" = "True" ]; then
        log_error "SECURITY ALERT: Public IP is still enabled!"
        echo "Please manually disable it with:"
        echo "  gcloud sql instances patch $INSTANCE_ID --project=$PROJECT_ID --no-assign-ip --quiet"
        return 1
    elif [ "$PUBLIC_IP_ENABLED" = "False" ]; then
        log_success "Verified: Public IP is disabled"
    else
        log_warning "Could not verify public IP status. Please check manually."
    fi

    return 0
}

# Start Cloud SQL Proxy
start_proxy() {
    log_info "Starting Cloud SQL Proxy on port $PROXY_PORT..."

    # Kill any existing proxy on this port
    pkill -f "cloud-sql-proxy.*$PROXY_PORT" 2>/dev/null || true
    sleep 1

    # Verify port is free
    if lsof -i :$PROXY_PORT >/dev/null 2>&1; then
        log_error "Port $PROXY_PORT is still in use. Please kill the process and try again:"
        lsof -i :$PROXY_PORT
        return 1
    fi

    # Get connection name
    CONNECTION_NAME=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(connectionName)")

    log_info "Connection name: $CONNECTION_NAME"

    # Start proxy in background
    cloud-sql-proxy "$CONNECTION_NAME" --port $PROXY_PORT > /tmp/cloud-sql-proxy.log 2>&1 &
    PROXY_PID=$!

    # Wait for proxy to be ready
    log_info "Waiting for proxy to be ready..."
    sleep 3

    # Check if the proxy process is still running
    if ! kill -0 $PROXY_PID 2>/dev/null; then
        log_error "Cloud SQL Proxy failed to start"
        cat /tmp/cloud-sql-proxy.log
        return 1
    fi

    # Verify proxy is listening on port
    if ! lsof -i :$PROXY_PORT >/dev/null 2>&1; then
        log_error "Cloud SQL Proxy is not listening on port $PROXY_PORT"
        kill $PROXY_PID 2>/dev/null || true
        return 1
    fi

    log_success "Cloud SQL Proxy is ready (PID: $PROXY_PID)"
    return 0
}

# Stop Cloud SQL Proxy
stop_proxy() {
    if [ -n "${PROXY_PID:-}" ]; then
        log_info "Stopping Cloud SQL Proxy (PID: $PROXY_PID)..."
        kill "$PROXY_PID" 2>/dev/null || true
    fi

    # Also kill any other proxies on this port
    pkill -f "cloud-sql-proxy.*$PROXY_PORT" 2>/dev/null || true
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
    local exit_code=$?

    echo ""
    log_info "Cleaning up..."

    # Stop the proxy
    stop_proxy

    # CRITICAL: Always disable public IP for security
    if ! disable_public_ip; then
        log_error "Failed to disable public IP during cleanup"
        exit_code=1
    fi

    if [ $exit_code -eq 0 ]; then
        log_success "Cleanup completed successfully"
    else
        log_warning "Script failed but security cleanup attempted"
    fi

    exit $exit_code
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

    # Authenticate with Google Cloud
    if ! authenticate_gcloud; then
        exit 1
    fi

    # Get password from Secret Manager
    if ! get_password_from_secret_manager; then
        exit 1
    fi

    # Verify instance exists
    verify_instance

    # Get confirmation BEFORE starting proxy
    confirm_action

    # Enable public IP temporarily
    enable_public_ip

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
