#!/bin/bash

# Local PostgreSQL Setup Script for Development
# This script sets up a local PostgreSQL database for development
# Designed to work with Postgres.app on macOS

set -euo pipefail

# Configuration
DATABASE_NAME="my_eb_app_dev"
DATABASE_USER="${USER}"  # Use current system user
POSTGRES_APP_PATH="/Applications/Postgres.app"
POSTGRES_BIN_PATH="$POSTGRES_APP_PATH/Contents/Versions/17/bin"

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

# Check if Postgres.app is installed
check_postgres_app() {
    if [ -d "$POSTGRES_APP_PATH" ]; then
        log_success "Postgres.app found at $POSTGRES_APP_PATH"

        # Check if version 17 is installed
        if [ -d "$POSTGRES_BIN_PATH" ]; then
            log_success "PostgreSQL 17 directory found"
        else
            log_error "PostgreSQL 17 not found. Please install from:"
            echo "https://github.com/PostgresApp/PostgresApp/releases/download/v2.8.5/Postgres-2.8.5-17.dmg"
            exit 1
        fi
    else
        log_error "Postgres.app not found. Please install from:"
        echo "https://github.com/PostgresApp/PostgresApp/releases/download/v2.8.5/Postgres-2.8.5-17.dmg"
        echo ""
        echo "After installing:"
        echo "1. Open Postgres.app"
        echo "2. Click 'Initialize' to create a default server"
        echo "3. Make sure PostgreSQL 17 is selected"
        echo "4. Start the server"
        echo "5. Run this script again"
        exit 1
    fi
}

# Check if PostgreSQL server is running
check_postgres_running() {
    log_info "Checking if PostgreSQL server is running..."

    # Try to connect to PostgreSQL
    if "$POSTGRES_BIN_PATH/pg_isready" -q 2>/dev/null; then
        log_success "PostgreSQL server is running"
    else
        log_error "PostgreSQL server is not running"
        echo ""
        echo "Please:"
        echo "1. Open Postgres.app"
        echo "2. Click on the server to start it"
        echo "3. Wait for the elephant icon to turn black in the menu bar"
        echo "4. Run this script again"
        exit 1
    fi
}

# Add Postgres.app binaries to PATH if not already there
setup_path() {
    log_info "Checking PATH configuration..."

    # Check if psql is available
    if ! command -v psql >/dev/null 2>&1; then
        log_warning "psql not found in PATH"

        # Detect shell
        SHELL_NAME=$(basename "$SHELL")
        if [ "$SHELL_NAME" = "zsh" ]; then
            RC_FILE="$HOME/.zshrc"
        elif [ "$SHELL_NAME" = "bash" ]; then
            RC_FILE="$HOME/.bash_profile"
        else
            RC_FILE="$HOME/.profile"
        fi

        log_info "Adding Postgres.app to your $RC_FILE"

        # Add to shell config
        echo "" >> "$RC_FILE"
        echo "# Postgres.app" >> "$RC_FILE"
        echo "export PATH=\"$POSTGRES_BIN_PATH:\$PATH\"" >> "$RC_FILE"

        log_success "Added Postgres.app to PATH"
        log_warning "Please restart your terminal or run: source $RC_FILE"

        # For this session, add to PATH
        export PATH="$POSTGRES_BIN_PATH:$PATH"
    else
        log_success "psql found in PATH"
    fi
}

# Check if database exists
database_exists() {
    "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -lqt | cut -d \| -f 1 | grep -qw "$DATABASE_NAME"
}

# Create database if it doesn't exist
create_database() {
    if database_exists; then
        log_success "Database '$DATABASE_NAME' already exists"

        # Ask if user wants to recreate it
        read -p "Do you want to DROP and recreate the database? (y/n): " -n 1 -r
        echo
        if [[ $REPLY =~ ^[Yy]$ ]]; then
            log_warning "Dropping existing database..."
            "$POSTGRES_BIN_PATH/dropdb" -U "$DATABASE_USER" "$DATABASE_NAME"
            "$POSTGRES_BIN_PATH/createdb" -U "$DATABASE_USER" "$DATABASE_NAME"
            log_success "Database recreated"
        fi
    else
        log_info "Creating database '$DATABASE_NAME'..."
        "$POSTGRES_BIN_PATH/createdb" -U "$DATABASE_USER" "$DATABASE_NAME"
        log_success "Database created"
    fi
}

# Enable required extensions
enable_extensions() {
    log_info "Enabling required PostgreSQL extensions..."

    "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -d "$DATABASE_NAME" -c "CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\";" >/dev/null 2>&1 || true
    "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -d "$DATABASE_NAME" -c "CREATE EXTENSION IF NOT EXISTS \"pgcrypto\";" >/dev/null 2>&1 || true

    log_success "Extensions enabled"
}

# Run migrations
run_migrations() {
    log_info "Running database migrations..."

    # Get script directory
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    MIGRATIONS_DIR="$SCRIPT_DIR/../migrations"

    if [ ! -d "$MIGRATIONS_DIR" ]; then
        log_error "Migrations directory not found: $MIGRATIONS_DIR"
        return 1
    fi

    # Run each migration file in order
    for migration in "$MIGRATIONS_DIR"/*.sql; do
        if [ -f "$migration" ]; then
            filename=$(basename "$migration")
            log_info "Running migration: $filename"

            if "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -d "$DATABASE_NAME" \
                -v ON_ERROR_STOP=1 -f "$migration" >/dev/null; then
                log_success "Migration $filename completed"
            else
                log_error "Migration $filename failed"
                echo "You can check the error by running:"
                echo "psql -U $DATABASE_USER -d $DATABASE_NAME -f $migration"
                return 1
            fi
        fi
    done

    log_success "All migrations completed successfully"
}

# Create or update .env.local file
create_env_file() {
    SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
    ENV_FILE="$SCRIPT_DIR/../.env.local"

    if [ -f "$ENV_FILE" ]; then
        log_info ".env.local already exists"

        # Check if DATABASE_URL is set for local
        if grep -q "^DATABASE_URL=postgresql://localhost:5432/$DATABASE_NAME" "$ENV_FILE"; then
            log_success "DATABASE_URL already configured for local development"
        else
            # Backup existing file
            cp "$ENV_FILE" "$ENV_FILE.backup"
            log_info "Backed up existing .env.local to .env.local.backup"

            # Update DATABASE_URL
            if grep -q "^DATABASE_URL=" "$ENV_FILE"; then
                # Replace existing DATABASE_URL
                sed -i '' "s|^DATABASE_URL=.*|DATABASE_URL=postgresql://localhost:5432/$DATABASE_NAME|" "$ENV_FILE"
                log_success "Updated DATABASE_URL for local development"
            else
                # Add DATABASE_URL
                echo "" >> "$ENV_FILE"
                echo "# Local PostgreSQL Database" >> "$ENV_FILE"
                echo "DATABASE_URL=postgresql://localhost:5432/$DATABASE_NAME" >> "$ENV_FILE"
                log_success "Added DATABASE_URL for local development"
            fi
        fi
    else
        log_info "Creating .env.local file..."
        cat > "$ENV_FILE" << EOF
# Local PostgreSQL Database
DATABASE_URL=postgresql://localhost:5432/$DATABASE_NAME

# Environment
NODE_ENV=development

# Add your other environment variables below
EOF
        log_success ".env.local file created"
    fi
}

# Test database connection
test_connection() {
    log_info "Testing database connection..."

    # Test connection and count tables
    TABLE_COUNT=$("$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -d "$DATABASE_NAME" -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';" 2>/dev/null | xargs)

    if [ -n "$TABLE_COUNT" ] && [ "$TABLE_COUNT" -gt 0 ]; then
        log_success "Database connection successful! Found $TABLE_COUNT tables."
    else
        log_error "Could not connect or no tables found"
        return 1
    fi

    # Show some sample data
    log_info "Database tables:"
    "$POSTGRES_BIN_PATH/psql" -U "$DATABASE_USER" -d "$DATABASE_NAME" -c "\dt" 2>/dev/null || true
}

# Create helpful aliases
create_aliases() {
    log_info "Creating helpful database aliases..."

    ALIAS_FILE="$HOME/.my-eb-app-aliases"

    cat > "$ALIAS_FILE" << EOF
# my-eb-app Database Aliases
alias eb-db="psql -U $DATABASE_USER -d $DATABASE_NAME"
alias eb-db-reset="$SCRIPT_DIR/setup-local-postgres.sh"
alias eb-db-backup="pg_dump -U $DATABASE_USER $DATABASE_NAME > ~/Desktop/${DATABASE_NAME}_backup_\$(date +%Y%m%d_%H%M%S).sql"
alias eb-db-psql="psql -U $DATABASE_USER -d $DATABASE_NAME"
EOF

    log_success "Created aliases file: $ALIAS_FILE"
    echo ""
    echo "To use these aliases, add this to your shell config:"
    echo "  source $ALIAS_FILE"
    echo ""
    echo "Aliases available:"
    echo "  eb-db         - Connect to the database"
    echo "  eb-db-reset   - Reset and recreate the database"
    echo "  eb-db-backup  - Backup database to Desktop"
    echo "  eb-db-psql    - Connect with psql"
}

# Main execution
main() {
    echo "=========================================="
    echo "   Local PostgreSQL Setup for my-eb-app"
    echo "=========================================="
    echo ""

    # Step 1: Check Postgres.app installation
    check_postgres_app

    # Step 2: Check if PostgreSQL is running
    check_postgres_running

    # Step 3: Setup PATH
    setup_path

    # Step 4: Create database
    create_database

    # Step 5: Enable extensions
    enable_extensions

    # Step 6: Run migrations
    run_migrations

    # Step 7: Create .env.local
    create_env_file

    # Step 8: Test connection
    test_connection

    # Step 9: Create aliases
    create_aliases

    echo ""
    echo "=========================================="
    log_success "Local PostgreSQL setup completed!"
    echo "=========================================="
    echo ""
    echo "Your local development database is ready!"
    echo ""
    echo "Quick Start:"
    echo "  1. Start backend:  cd apps/backend && npm run dev"
    echo "  2. Connect to DB:  psql -U $DATABASE_USER -d $DATABASE_NAME"
    echo "  3. View tables:    \\dt (when connected)"
    echo ""
    echo "Database Details:"
    echo "  Host:     localhost"
    echo "  Port:     5432"
    echo "  Database: $DATABASE_NAME"
    echo "  User:     $DATABASE_USER"
    echo "  Password: (none - local trust auth)"
    echo ""
    echo "Connection String:"
    echo "  postgresql://localhost:5432/$DATABASE_NAME"
    echo ""
}

# Run main function
main "$@"