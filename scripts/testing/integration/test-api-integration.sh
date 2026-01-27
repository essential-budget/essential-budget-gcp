#!/bin/bash

# API Integration Test Script with Firebase Emulator
# This script starts Firebase emulator, creates a test database, runs migrations, and tests all API endpoints

set -euo pipefail

# Configuration
TEST_DATABASE="my_eb_app_test"
POSTGRES_BIN="/opt/homebrew/opt/postgresql@18/bin"
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BACKEND_DIR="$SCRIPT_DIR/../../../apps/backend"
TEST_PORT=3456  # Use less common port for test server
EMULATOR_PORT=9099
EMULATOR_UI_PORT=4001
ORIGINAL_ENV_FILE="$BACKEND_DIR/.env.local"
TEST_ENV_FILE="$BACKEND_DIR/.env.test"

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

# Helper functions
log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $1"; }
log_warning() { echo -e "${YELLOW}[WARNING]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_emulator() { echo -e "${MAGENTA}[EMULATOR]${NC} $1"; }

# PIDs for cleanup
EMULATOR_PID=""
TEST_SERVER_PID=""

# Cleanup function
cleanup() {
    log_info "Cleaning up..."

    # Stop test server if running
    if [ -n "${TEST_SERVER_PID:-}" ]; then
        log_info "Stopping test server (PID: $TEST_SERVER_PID)..."
        kill $TEST_SERVER_PID 2>/dev/null || true
        wait $TEST_SERVER_PID 2>/dev/null || true
    fi

    # Stop Firebase emulator if running
    if [ -n "${EMULATOR_PID:-}" ]; then
        log_emulator "Stopping Firebase emulator (PID: $EMULATOR_PID)..."
        kill $EMULATOR_PID 2>/dev/null || true
        wait $EMULATOR_PID 2>/dev/null || true
    fi

    # Kill any remaining processes on emulator ports
    lsof -ti :$EMULATOR_PORT 2>/dev/null | xargs kill -9 2>/dev/null || true
    lsof -ti :$EMULATOR_UI_PORT 2>/dev/null | xargs kill -9 2>/dev/null || true

    # Remove test env file
    if [ -f "$TEST_ENV_FILE" ]; then
        rm "$TEST_ENV_FILE"
        log_info "Removed test environment file"
    fi

    # Never drop the test database at the end (it's cleaned up at the start of next run)
    log_info "Test database '$TEST_DATABASE' preserved"
}

# Set trap for cleanup
trap cleanup EXIT INT TERM

# Function to kill process on port
kill_port() {
    local port=$1
    local pid=$(lsof -ti :$port 2>/dev/null)
    if [ -n "$pid" ]; then
        log_warning "Port $port is in use by PID $pid. Killing it..."
        kill -9 $pid 2>/dev/null || true
        sleep 1
    fi
}

# Function to check if Firebase CLI is installed
check_firebase_cli() {
    if ! command -v firebase &> /dev/null; then
        log_warning "Firebase CLI not found. Installing..."
        bun install -g firebase-tools
    else
        log_success "Firebase CLI found: $(firebase --version)"
    fi
}

# Main test sequence
main() {
    echo "=========================================="
    echo "   🧪 API Integration Test Suite"
    echo "   (with Firebase Auth Emulator)"
    echo "=========================================="
    echo ""

    # Step 1: Check Firebase CLI
    log_info "Checking Firebase CLI..."
    check_firebase_cli

    # Step 2: Check PostgreSQL is running
    log_info "Checking PostgreSQL status..."
    if ! "$POSTGRES_BIN/pg_isready" -q 2>/dev/null; then
        log_error "PostgreSQL is not running. Please start it: brew services start postgresql@17"
        exit 1
    fi
    log_success "PostgreSQL is running"

    # Step 3: Kill any process using our ports
    kill_port $TEST_PORT
    kill_port $EMULATOR_PORT
    kill_port $EMULATOR_UI_PORT

    # Step 4: Start Firebase Auth Emulator
    log_emulator "Starting Firebase Auth Emulator..."
    cd "$BACKEND_DIR"

    # Start emulator in background
    firebase emulators:start --only auth --project test-project > /tmp/firebase-emulator.log 2>&1 &
    EMULATOR_PID=$!

    # Wait for emulator to be ready
    log_emulator "Waiting for emulator to be ready..."
    for i in {1..30}; do
        if curl -s "http://localhost:$EMULATOR_PORT" >/dev/null 2>&1; then
            log_success "Firebase Auth Emulator is ready (PID: $EMULATOR_PID)"
            log_emulator "Emulator UI available at: http://localhost:$EMULATOR_UI_PORT"
            break
        fi
        if [ $i -eq 30 ]; then
            log_error "Firebase emulator failed to start"
            cat /tmp/firebase-emulator.log
            exit 1
        fi
        sleep 1
    done

    # Step 5: Drop and create test database (ALWAYS use test database, never dev/prod)
    log_info "Preparing test database '$TEST_DATABASE'..."

    # SAFETY CHECK: Never allow using production or development databases
    if [ "$TEST_DATABASE" = "my_eb_app" ] || [ "$TEST_DATABASE" = "my_eb_app_dev" ]; then
        log_error "SAFETY: Cannot use production or development database for tests!"
        log_error "Test database must be named 'my_eb_app_test'"
        exit 1
    fi

    # Force disconnect any existing connections and drop the database
    if "$POSTGRES_BIN/psql" -d postgres -lqt | cut -d \| -f 1 | grep -qw "$TEST_DATABASE"; then
        log_info "Database exists, dropping it..."
        # Terminate ALL connections to the test database (force disconnect)
        "$POSTGRES_BIN/psql" -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TEST_DATABASE';" >/dev/null 2>&1 || true
        # Give connections time to close
        sleep 2
        # Drop the database with force flag
        if ! "$POSTGRES_BIN/dropdb" --if-exists --force "$TEST_DATABASE" 2>/dev/null; then
            # If it still fails, try one more time after another pause
            log_warning "Retrying database drop..."
            sleep 2
            "$POSTGRES_BIN/dropdb" --if-exists --force "$TEST_DATABASE"
        fi
    fi

    # Create fresh database
    "$POSTGRES_BIN/createdb" "$TEST_DATABASE"
    log_success "Test database '$TEST_DATABASE' created (fresh for testing)"

    # Step 6: Run migrations
    log_info "Running migrations on test database..."
    for migration in "$BACKEND_DIR"/migrations/*.sql; do
        if [ -f "$migration" ]; then
            filename=$(basename "$migration")
            log_info "  Running $filename..."
            "$POSTGRES_BIN/psql" -d "$TEST_DATABASE" -f "$migration" -q
        fi
    done
    log_success "All migrations completed"

    # Step 7: Create test environment file
    log_info "Creating test environment configuration..."

    # Start with empty or existing env file
    if [ -f "$ORIGINAL_ENV_FILE" ]; then
        cp "$ORIGINAL_ENV_FILE" "$TEST_ENV_FILE"
    else
        touch "$TEST_ENV_FILE"
    fi

    # Update/add required environment variables (macOS compatible sed)
    if grep -q "DATABASE_URL=" "$TEST_ENV_FILE"; then
        sed -i '' "s|DATABASE_URL=.*|DATABASE_URL=postgresql://localhost:5432/$TEST_DATABASE|" "$TEST_ENV_FILE"
    else
        echo "DATABASE_URL=postgresql://localhost:5432/$TEST_DATABASE" >> "$TEST_ENV_FILE"
    fi

    if grep -q "PORT=" "$TEST_ENV_FILE"; then
        sed -i '' "s|PORT=.*|PORT=$TEST_PORT|" "$TEST_ENV_FILE"
    else
        echo "PORT=$TEST_PORT" >> "$TEST_ENV_FILE"
    fi

    # Add test environment flags
    echo "" >> "$TEST_ENV_FILE"
    echo "# Test Environment Configuration" >> "$TEST_ENV_FILE"
    echo "ENABLE_TRACING=true" >> "$TEST_ENV_FILE"
    echo "IS_TEST_ENVIRONMENT=true" >> "$TEST_ENV_FILE"
    echo "NODE_ENV=test" >> "$TEST_ENV_FILE"
    echo "USE_FIREBASE_EMULATOR=true" >> "$TEST_ENV_FILE"
    echo "FIREBASE_AUTH_EMULATOR_HOST=localhost:$EMULATOR_PORT" >> "$TEST_ENV_FILE"
    echo "FIREBASE_PROJECT_ID=your-firebase-app" >> "$TEST_ENV_FILE"

    # Add other required env vars if not present
    grep -q "ALLOWED_ORIGINS=" "$TEST_ENV_FILE" || echo "ALLOWED_ORIGINS=http://localhost:4000" >> "$TEST_ENV_FILE"

    log_success "Test environment configured with Firebase Emulator"

    # Step 8: Start test server
    log_info "Starting test server on port $TEST_PORT..."
    cd "$BACKEND_DIR"

    # Start server in background with test env and emulator settings
    # Read environment file but don't export (avoid parse errors)
    NODE_ENV=test USE_FIREBASE_EMULATOR=true FIREBASE_AUTH_EMULATOR_HOST=localhost:$EMULATOR_PORT DATABASE_URL=postgresql://localhost:5432/$TEST_DATABASE PORT=$TEST_PORT ~/.bun/bin/bun run --hot src/index.ts &
    TEST_SERVER_PID=$!

    # Wait for server to be ready
    log_info "Waiting for test server to be ready..."
    for i in {1..30}; do
        if curl -s "http://localhost:$TEST_PORT/health" >/dev/null 2>&1; then
            log_success "Test server is ready (PID: $TEST_SERVER_PID)"
            break
        fi
        if [ $i -eq 30 ]; then
            log_error "Test server failed to start"
            exit 1
        fi
        sleep 1
    done

    # Step 9: Run the API tests
    log_info "Running API integration tests..."
    echo ""
    echo "=========================================="
    log_emulator "🧪 All tests run locally with Firebase Emulator"
    log_emulator "📊 View emulator UI at: http://localhost:$EMULATOR_UI_PORT"
    echo "=========================================="
    echo ""

    # Choose which test file to run
    # If no argument provided, run ALL integration tests
    # If argument provided, run specific test file
    cd "$BACKEND_DIR"

    if [ -n "${1:-}" ]; then
        # Specific test file requested
        TEST_FILE="$1"

        # Check if the test suite file exists
        if [ ! -f "$BACKEND_DIR/integration-tests/$TEST_FILE" ]; then
            log_error "Test file not found: $TEST_FILE"
            log_info "Available test files:"
            ls -1 "$BACKEND_DIR/integration-tests"/*.test.ts 2>/dev/null | xargs -n1 basename
            exit 1
        fi

        log_info "Running specific test file: $TEST_FILE"
        TEST_PATTERN="./integration-tests/$TEST_FILE"
    else
        # No argument - run ALL integration tests
        log_info "Running ALL integration tests"
        TEST_PATTERN="./integration-tests"
    fi

    # Use bun test to run the test suite(s) with emulator environment
    if USE_FIREBASE_EMULATOR=true FIREBASE_AUTH_EMULATOR_HOST=localhost:$EMULATOR_PORT TEST_DATABASE=$TEST_DATABASE ~/.bun/bin/bun test $TEST_PATTERN; then
        echo ""
        echo "=========================================="
        log_success "All API integration tests passed!"
        echo "=========================================="
    else
        echo ""
        echo "=========================================="
        log_error "Some tests failed"
        echo "=========================================="
        exit 1
    fi

    # Always preserve the test database for inspection
    echo ""
    log_info "Test database '$TEST_DATABASE' preserved for inspection"
    log_info "Connect with: psql -d $TEST_DATABASE"
    log_emulator "Firebase Emulator was used for authentication (completely local)"
}

# Run main function
main "$@"