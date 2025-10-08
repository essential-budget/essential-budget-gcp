#!/bin/bash

# Cloud SQL Setup Script
# This script is idempotent - it can be run multiple times safely
# It will never delete existing resources, only create missing ones

set -euo pipefail

# Configuration
PROJECT_ID="your-firebase-app"
INSTANCE_ID="your-app-prod"
DATABASE_NAME="my-eb-app"
REGION="us-central1"
DB_USER="backend-app"

# Password storage location (in user's home directory)
PASSWORD_FILE="$HOME/.my-eb-app/db-passwords"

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

# Save passwords securely
save_passwords() {
    # Create directory if it doesn't exist
    mkdir -p "$(dirname "$PASSWORD_FILE")"
    chmod 700 "$(dirname "$PASSWORD_FILE")"

    # Save passwords to file
    cat > "$PASSWORD_FILE" << EOF
# Cloud SQL Database Passwords
# Generated: $(date)
# Project: $PROJECT_ID
# Instance: $INSTANCE_ID

export DB_PASSWORD="${DB_PASSWORD}"
export ROOT_PASSWORD="${ROOT_PASSWORD:-}"
EOF

    # Secure the file
    chmod 600 "$PASSWORD_FILE"
    log_success "Passwords saved securely to $PASSWORD_FILE"
}

# Load password from macOS keychain
load_password_from_keychain() {
    if command_exists security; then
        log_info "Attempting to load password from keychain..."
        DB_PASSWORD=$(security find-generic-password -w -a "$USER" -s "DATABASE_PASSWORD" 2>/dev/null || echo "")
        if [ -n "$DB_PASSWORD" ]; then
            log_success "Password loaded from keychain"
            return 0
        fi
    fi
    return 1
}

# Load saved passwords if they exist
load_passwords() {
    # Try keychain first
    if load_password_from_keychain; then
        return 0
    fi

    # Fall back to password file
    if [ -f "$PASSWORD_FILE" ]; then
        log_info "Loading saved passwords from $PASSWORD_FILE"
        # shellcheck source=/dev/null
        source "$PASSWORD_FILE"
        return 0
    else
        return 1
    fi
}

# Check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Check if gcloud is installed
check_gcloud() {
    if ! command_exists gcloud; then
        log_error "gcloud CLI is not installed. Please install it first:"
        echo "https://cloud.google.com/sdk/docs/install"
        exit 1
    fi
}

# Check if psql is installed
check_psql() {
    if ! command_exists psql; then
        log_error "psql is not installed. Please install PostgreSQL client tools:"
        echo "brew install postgresql (macOS)"
        echo "apt-get install postgresql-client (Linux)"
        exit 1
    fi
}

# Check if cloud-sql-proxy is installed
check_proxy() {
    if ! command_exists cloud-sql-proxy; then
        log_warning "cloud-sql-proxy is not installed. Installing..."
        if [[ "$OSTYPE" == "darwin"* ]]; then
            brew install cloud-sql-proxy
        else
            log_error "Please install cloud-sql-proxy manually:"
            echo "https://cloud.google.com/sql/docs/postgres/sql-proxy"
            exit 1
        fi
    fi
}

# Login to gcloud
gcloud_login() {
    log_info "Checking gcloud authentication..."

    # Check if already authenticated
    if gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
        ACTIVE_ACCOUNT=$(gcloud auth list --filter=status:ACTIVE --format="value(account)")
        log_success "Already authenticated as: $ACTIVE_ACCOUNT"

        # Confirm with user
        read -p "Continue with this account? (y/n): " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            log_info "Logging in with different account..."
            gcloud auth login --no-launch-browser
        fi
    else
        log_info "Not authenticated. Logging in..."
        gcloud auth login --no-launch-browser
    fi

    # Set the project
    log_info "Setting project to $PROJECT_ID..."
    gcloud config set project "$PROJECT_ID"

    # Enable required APIs
    log_info "Enabling required APIs..."
    gcloud services enable sqladmin.googleapis.com --project="$PROJECT_ID" || true
    gcloud services enable compute.googleapis.com --project="$PROJECT_ID" || true
}

# Check if Cloud SQL instance exists
instance_exists() {
    gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        >/dev/null 2>&1
}

# Create Cloud SQL instance if it doesn't exist
create_instance() {
    if instance_exists; then
        log_success "Cloud SQL instance '$INSTANCE_ID' already exists"

        # Check and report current configuration
        CURRENT_TIER=$(gcloud sql instances describe "$INSTANCE_ID" \
            --project="$PROJECT_ID" \
            --format="value(settings.tier)")
        CURRENT_VERSION=$(gcloud sql instances describe "$INSTANCE_ID" \
            --project="$PROJECT_ID" \
            --format="value(databaseVersion)")
        CURRENT_EDITION=$(gcloud sql instances describe "$INSTANCE_ID" \
            --project="$PROJECT_ID" \
            --format="value(settings.edition)")

        log_info "Current configuration:"
        echo "  - Version: $CURRENT_VERSION"
        echo "  - Edition: $CURRENT_EDITION"
        echo "  - Tier: $CURRENT_TIER"
    else
        log_info "Creating Cloud SQL instance '$INSTANCE_ID'..."

        # Prompt for root password if not provided
        if [ -z "${ROOT_PASSWORD:-}" ]; then
            log_info "Please set a root password for the database instance"
            while true; do
                read -sp "Enter root password: " ROOT_PASSWORD
                echo
                read -sp "Confirm root password: " ROOT_PASSWORD_CONFIRM
                echo
                if [ "$ROOT_PASSWORD" = "$ROOT_PASSWORD_CONFIRM" ]; then
                    break
                else
                    log_error "Passwords don't match. Please try again."
                fi
            done
        fi

        gcloud sql instances create "$INSTANCE_ID" \
            --project="$PROJECT_ID" \
            --database-version=POSTGRES_18 \
            --edition=ENTERPRISE \
            --tier=db-n1-standard-1 \
            --region="$REGION" \
            --network=default \
            --no-assign-ip \
            --root-password="$ROOT_PASSWORD" \
            --backup-start-time=03:00 \
            --no-backup \
            --maintenance-window-day=SUN \
            --maintenance-window-hour=03 \
            --maintenance-release-channel=production \
            --labels=app=my-eb-app,environment=production

        log_success "Cloud SQL instance created successfully (Private IP only - no public access)"
    fi
}

# Check if database exists
database_exists() {
    gcloud sql databases list \
        --instance="$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(name)" | grep -q "^${DATABASE_NAME}$"
}

# Create database if it doesn't exist
create_database() {
    if database_exists; then
        log_success "Database '$DATABASE_NAME' already exists"
    else
        log_info "Creating database '$DATABASE_NAME'..."

        gcloud sql databases create "$DATABASE_NAME" \
            --instance="$INSTANCE_ID" \
            --project="$PROJECT_ID"

        log_success "Database created successfully"
    fi
}

# Check if user exists
user_exists() {
    gcloud sql users list \
        --instance="$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(name)" | grep -q "^${DB_USER}$"
}

# Create user if it doesn't exist
create_user() {
    if user_exists; then
        log_success "User '$DB_USER' already exists"

        # If password not provided, we need it for migrations
        if [ -z "${DB_PASSWORD:-}" ]; then
            log_info "User exists but password needed for migrations"
            read -sp "Enter password for existing user '$DB_USER': " DB_PASSWORD
            echo
        fi
    else
        log_info "Creating user '$DB_USER'..."

        # Prompt for user password if not provided
        if [ -z "${DB_PASSWORD:-}" ]; then
            log_info "Please set a password for the database user"
            while true; do
                read -sp "Enter password for user '$DB_USER': " DB_PASSWORD
                echo
                read -sp "Confirm password: " DB_PASSWORD_CONFIRM
                echo
                if [ "$DB_PASSWORD" = "$DB_PASSWORD_CONFIRM" ]; then
                    break
                else
                    log_error "Passwords don't match. Please try again."
                fi
            done
        fi

        gcloud sql users create "$DB_USER" \
            --instance="$INSTANCE_ID" \
            --password="$DB_PASSWORD" \
            --project="$PROJECT_ID"

        log_success "User created successfully"
    fi
}

# Start Cloud SQL Proxy
start_proxy() {
    log_info "Starting Cloud SQL Proxy..."

    # Kill any existing proxy processes
    pkill -f "cloud-sql-proxy.*$INSTANCE_ID" || true
    sleep 2

    # Get connection name
    CONNECTION_NAME=$(gcloud sql instances describe "$INSTANCE_ID" \
        --project="$PROJECT_ID" \
        --format="value(connectionName)")

    # Start proxy in background
    cloud-sql-proxy --port 5432 "$CONNECTION_NAME" &
    PROXY_PID=$!

    # Wait for proxy to be ready
    log_info "Waiting for proxy to be ready..."
    for i in {1..30}; do
        if nc -z localhost 5432 2>/dev/null; then
            log_success "Cloud SQL Proxy is ready (PID: $PROXY_PID)"
            return 0
        fi
        sleep 1
    done

    log_error "Cloud SQL Proxy failed to start"
    return 1
}

# Stop Cloud SQL Proxy
stop_proxy() {
    log_info "Stopping Cloud SQL Proxy..."
    pkill -f "cloud-sql-proxy.*$INSTANCE_ID" || true
}

# Run migrations
run_migrations() {
    log_info "Running database migrations..."

    # Check if migrations directory exists
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    MIGRATIONS_DIR="$SCRIPT_DIR/../migrations"

    if [ ! -d "$MIGRATIONS_DIR" ]; then
        log_error "Migrations directory not found: $MIGRATIONS_DIR"
        return 1
    fi

    # DB_PASSWORD should already be set from create_user()
    if [ -z "${DB_PASSWORD:-}" ]; then
        log_error "Database password not available. This should not happen."
        return 1
    fi

    # Export for psql to use
    export PGPASSWORD="$DB_PASSWORD"

    # Run each migration file in order
    for migration in "$MIGRATIONS_DIR"/*.sql; do
        if [ -f "$migration" ]; then
            filename=$(basename "$migration")
            log_info "Running migration: $filename"

            if psql -h localhost -p 5432 -U "$DB_USER" -d "$DATABASE_NAME" \
                -v ON_ERROR_STOP=1 -f "$migration"; then
                log_success "Migration $filename completed"
            else
                log_error "Migration $filename failed"
                return 1
            fi
        fi
    done

    # Clean up
    unset PGPASSWORD

    log_success "All migrations completed successfully"
}

# Create .env.local file if it doesn't exist
create_env_file() {
    ENV_FILE="$SCRIPT_DIR/../.env.local"
    ENV_PROD_FILE="$SCRIPT_DIR/../.env.production.local"

    # Create .env.local for local PostgreSQL development
    if [ -f "$ENV_FILE" ]; then
        log_info ".env.local already exists"

        # Check if DATABASE_URL is set
        if grep -q "^DATABASE_URL=" "$ENV_FILE"; then
            log_success "DATABASE_URL already configured in .env.local"
        else
            log_warning "Adding DATABASE_URL to existing .env.local"
            echo "" >> "$ENV_FILE"
            echo "# Local PostgreSQL Database Connection" >> "$ENV_FILE"
            echo "DATABASE_URL=postgresql://localhost:5432/my_eb_app_dev" >> "$ENV_FILE"
        fi
    else
        log_info "Creating .env.local file..."
        cat > "$ENV_FILE" << EOF
# Local PostgreSQL Database Connection (recommended for development)
DATABASE_URL=postgresql://localhost:5432/my_eb_app_dev

# Cloud SQL Instance Connection Name (for production)
INSTANCE_CONNECTION_NAME=${PROJECT_ID}:${REGION}:${INSTANCE_ID}

# Environment
NODE_ENV=development
EOF
        log_success ".env.local file created"
    fi

    # Create .env.production.local for Cloud SQL Proxy debugging
    if [ ! -f "$ENV_PROD_FILE" ]; then
        log_info "Creating .env.production.local file for Cloud SQL Proxy debugging..."
        cat > "$ENV_PROD_FILE" << EOF
# Cloud SQL Database Connection (via Cloud SQL Proxy on port 5433)
# SECURITY: Only use for production debugging, not daily development
DATABASE_URL=postgresql://${DB_USER}:${DB_PASSWORD}@localhost:5433/${DATABASE_NAME}

# Cloud SQL Instance Connection Name
INSTANCE_CONNECTION_NAME=${PROJECT_ID}:${REGION}:${INSTANCE_ID}

# Environment
NODE_ENV=production
EOF
        log_success ".env.production.local created (remember to add to .gitignore)"

        # Ensure .env.production.local is in .gitignore
        GITIGNORE="$SCRIPT_DIR/../.gitignore"
        if [ -f "$GITIGNORE" ]; then
            if ! grep -q ".env.production.local" "$GITIGNORE"; then
                echo ".env.production.local" >> "$GITIGNORE"
                log_success "Added .env.production.local to .gitignore"
            fi
        fi
    fi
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
    echo "   Cloud SQL Setup Script"
    echo "=========================================="
    echo

    # Check prerequisites
    check_gcloud
    check_psql
    check_proxy

    # Try to load saved passwords
    load_passwords || true

    # Step 1: Login to gcloud
    gcloud_login

    # Step 2: Create instance if needed
    create_instance

    # Step 3: Create database if needed
    create_database

    # Step 4: Create user if needed
    create_user

    # Save passwords if we have them
    if [ -n "${DB_PASSWORD:-}" ]; then
        save_passwords
    fi

    # Step 5: Start Cloud SQL Proxy
    if start_proxy; then
        # Step 6: Run migrations
        run_migrations

        # Step 7: Create .env.local file
        create_env_file
    else
        log_error "Failed to start Cloud SQL Proxy"
        exit 1
    fi

    echo
    echo "=========================================="
    log_success "Cloud SQL setup completed successfully!"
    echo "=========================================="
    echo
    echo "Database Infrastructure Ready!"
    echo
    echo "LOCAL DEVELOPMENT (Recommended):"
    echo "1. Install PostgreSQL locally: brew install postgresql@17"
    echo "2. Create local database: createdb my_eb_app_dev"
    echo "3. Run migrations: psql my_eb_app_dev < migrations/001_initial_schema.sql"
    echo "4. Start your backend: cd apps/backend && npm run dev"
    echo
    echo "PRODUCTION DEBUGGING (When Needed):"
    echo "1. Start proxy on port 5433: cloud-sql-proxy --port 5433 $CONNECTION_NAME"
    echo "2. Connect: psql -h localhost -p 5433 -U $DB_USER -d $DATABASE_NAME"
    echo "3. Use .env.production.local for debugging"
    echo
    echo "CURRENT PROXY STATUS:"
    echo "- Cloud SQL Proxy is running (PID: $PROXY_PID) on port 5432"
    echo "- To stop: pkill -f cloud-sql-proxy"
    echo

    # Ask if user wants to keep proxy running
    read -p "Keep Cloud SQL Proxy running for testing? (y/n): " -n 1 -r
    echo
    if [[ $REPLY =~ ^[Yy]$ ]]; then
        log_info "Cloud SQL Proxy will continue running in background"
        log_warning "Remember: Use local PostgreSQL for daily development"
        trap - EXIT  # Remove the cleanup trap
    else
        log_info "Stopping Cloud SQL Proxy..."
        stop_proxy
        log_info "For local development, install PostgreSQL locally"
    fi
}

# Run main function
main "$@"