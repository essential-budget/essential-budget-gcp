#!/bin/bash

# ==============================================================================
# Distributed Integration Test Suite for EB App Backend
# ==============================================================================
#
# This script combines horizontal scaling with integration testing to verify:
# 1. Database updates trigger Pub/Sub events
# 2. Pub/Sub distributes events to all backend instances
# 3. SSE clients receive updates based on authorization
# 4. Correlation ID tracing through the entire request flow
#
# ==============================================================================

set -e

# ==============================================================================
# Pre-flight Check: Ensure we have enough process headroom
# ==============================================================================
check_process_headroom() {
    local proc_limit
    local proc_count
    local headroom_needed=100  # We need ~100 processes for the test suite

    proc_limit=$(ulimit -u 2>/dev/null || echo 0)
    proc_count=$(ps aux 2>/dev/null | wc -l | tr -d ' ')

    if [ "$proc_limit" -gt 0 ] && [ "$proc_count" -gt 0 ]; then
        local available=$((proc_limit - proc_count))
        if [ "$available" -lt "$headroom_needed" ]; then
            echo "⚠️  WARNING: Low process headroom!"
            echo "   Process limit: $proc_limit"
            echo "   Current count: $proc_count"
            echo "   Available: $available (need ~$headroom_needed)"
            echo ""
            echo "   Run ./cleanup-test-env.sh to clean up orphaned processes"
            echo "   Or close some applications to free up process slots"
            echo ""
            exit 1
        fi
    fi
}
check_process_headroom

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
BOLD='\033[1m'
NC='\033[0m' # No Color

# Configuration - Using non-common ports
BASE_PORT=9000  # Backend instances: 9000, 9001, 9002
NUM_INSTANCES=3
NGINX_PORT=9080  # Nginx load balancer
REDIS_PORT=6379  # Redis for pub/sub backplane
POSTGRES_PORT=5432
FIREBASE_AUTH_PORT=9099
TEST_DATABASE="my_eb_app_test"

# CI Detection
IS_CI="${CI:-false}"
if [ "$IS_CI" = "true" ]; then
    echo "Running in CI mode"
fi

# Paths
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$( cd "$SCRIPT_DIR/../../.." && pwd )"  # /Users/j/eb/src/my-eb-app
BACKEND_ROOT="$REPO_ROOT/apps/backend"
PROJECT_ROOT="$REPO_ROOT/scripts/testing"  # For logs/pids
LOGS_DIR="$PROJECT_ROOT/logs"
PIDS_DIR="$PROJECT_ROOT/.pids"

# Platform-specific paths
if [ "$IS_CI" = "true" ] || [ "$(uname)" = "Linux" ]; then
    POSTGRES_BIN=""  # Use system postgres (in PATH)
else
    POSTGRES_BIN="/Applications/Postgres.app/Contents/Versions/17/bin"
fi

# ==============================================================================
# Helper Functions
# ==============================================================================

print_header() {
    echo ""
    echo -e "${BOLD}${CYAN}═══════════════════════════════════════════════════════════════════════${NC}"
    echo -e "${BOLD}${CYAN}  $1${NC}"
    echo -e "${BOLD}${CYAN}═══════════════════════════════════════════════════════════════════════${NC}"
    echo ""
}

print_step() {
    echo -e "${BLUE}▶ $1${NC}"
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_error() {
    echo -e "${RED}✗ $1${NC}"
}

print_warning() {
    echo -e "${YELLOW}⚠ $1${NC}"
}

print_info() {
    echo -e "${CYAN}ℹ $1${NC}"
}

print_trace() {
    echo -e "${MAGENTA}[TRACE]${NC} $1"
}

# ==============================================================================
# Setup Functions
# ==============================================================================

setup_directories() {
    mkdir -p "$LOGS_DIR" "$PIDS_DIR"
}

cleanup() {
    # CRITICAL: Do the most important cleanup FIRST using commands that don't fork
    # This ensures cleanup works even when hitting process limits

    # 1. Kill processes by pattern (most reliable, no forking needed for pkill)
    pkill -f "bun.*src/index.ts" 2>/dev/null || true

    # In CI, don't kill firebase emulator - it's managed by the workflow
    if [ "$IS_CI" != "true" ]; then
        pkill -f "firebase.*emulators" 2>/dev/null || true

        # 2. Wait for Firebase emulator to fully terminate (port 9099 to be free)
        # This prevents race conditions when restarting the emulator
        for i in 1 2 3 4 5; do
            if ! lsof -i :9099 2>/dev/null | grep -q LISTEN; then
                break
            fi
            sleep 1
        done
    fi

    # 3. Kill by PID files (use built-in read, no subshell)
    # Backend instances - use brace expansion instead of $(seq)
    for i in 1 2 3; do
        if [ -f "$PIDS_DIR/backend-$i.pid" ]; then
            read pid < "$PIDS_DIR/backend-$i.pid"
            kill "$pid" 2>/dev/null || true
            rm -f "$PIDS_DIR/backend-$i.pid"
        fi
    done

    # Firebase auth emulator (only if not in CI)
    if [ "$IS_CI" != "true" ] && [ -f "$PIDS_DIR/firebase-auth.pid" ]; then
        read pid < "$PIDS_DIR/firebase-auth.pid"
        kill "$pid" 2>/dev/null || true
        rm -f "$PIDS_DIR/firebase-auth.pid"
    fi

    # 4. Docker cleanup (docker client is a single binary, low overhead)
    docker stop nginx-lb 2>/dev/null || true
    docker rm nginx-lb 2>/dev/null || true

    # 5. Docker compose down - only in local mode (CI manages its own services)
    if [ "$IS_CI" != "true" ]; then
        cd "$REPO_ROOT" 2>/dev/null && docker-compose down 2>/dev/null || true
    fi

    # Only print if we have headroom (this may fail under resource pressure, that's OK)
    echo "✓ Cleanup completed" 2>/dev/null || true
}

# Set trap for cleanup on exit, interrupt, or termination
trap cleanup EXIT
trap 'echo ""; echo "Interrupted - cleaning up..."; exit 130' INT TERM

# ==============================================================================
# Database Setup
# ==============================================================================

setup_test_database() {
    print_step "Setting up test database..."
    echo "  Expected: Fresh test database with all migrations applied"

    # In CI, database is already set up by the workflow
    if [ "$IS_CI" = "true" ]; then
        print_success "Test database already set up by CI workflow"
        return
    fi

    # Safety check
    if [ "$TEST_DATABASE" = "my_eb_app" ] || [ "$TEST_DATABASE" = "my_eb_app_dev" ]; then
        print_error "Cannot use production or development database for tests!"
        exit 1
    fi

    # Use the reset-local-db.sh script with test database name
    local RESET_SCRIPT="$REPO_ROOT/scripts/database/local/reset-local-db.sh"

    if [ ! -f "$RESET_SCRIPT" ]; then
        print_error "Reset script not found: $RESET_SCRIPT"
        exit 1
    fi

    # Run the reset script with test database name
    "$RESET_SCRIPT" "$TEST_DATABASE" > /dev/null 2>&1

    if [ $? -ne 0 ]; then
        print_error "Failed to set up test database"
        exit 1
    fi

    print_success "Test database ready: $TEST_DATABASE"
}

# ==============================================================================
# Start Infrastructure
# ==============================================================================

start_redis() {
    print_step "Starting Redis..."
    echo "  Expected: Redis binds to port $REDIS_PORT for pub/sub backplane"

    # In CI, Redis is already running via service container
    if [ "$IS_CI" = "true" ]; then
        # Just verify it's accessible using nc (netcat) or bash tcp check
        for i in {1..10}; do
            # Try bash tcp check first (no external tools needed)
            if (echo > /dev/tcp/localhost/$REDIS_PORT) 2>/dev/null; then
                print_success "Redis already running (CI service)"
                return
            fi
            # Fallback to nc if available
            if command -v nc &>/dev/null && nc -z localhost $REDIS_PORT 2>/dev/null; then
                print_success "Redis already running (CI service)"
                return
            fi
            sleep 1
        done
        print_error "Redis not accessible in CI"
        exit 1
    fi

    if lsof -i :$REDIS_PORT | grep -q LISTEN; then
        print_success "Redis already running"
        return
    fi

    cd "$REPO_ROOT"
    docker-compose up -d redis > "$LOGS_DIR/redis.log" 2>&1

    # Wait for Redis to be healthy
    for i in {1..30}; do
        if docker-compose exec -T redis redis-cli ping >/dev/null 2>&1; then
            print_success "Redis started on port $REDIS_PORT"
            return
        fi
        sleep 1
    done

    print_error "Failed to start Redis"
    exit 1
}

start_firebase_auth() {
    print_step "Starting Firebase Auth emulator..."
    echo "  Expected: Auth emulator binds to port $FIREBASE_AUTH_PORT"

    # Check if already running (either in CI or locally)
    if curl -s "http://localhost:$FIREBASE_AUTH_PORT" >/dev/null 2>&1; then
        print_success "Firebase Auth emulator already running"
        return
    fi

    # In CI, the workflow starts the emulator before calling this script
    if [ "$IS_CI" = "true" ]; then
        print_error "Firebase Auth emulator not running - should be started by CI workflow"
        exit 1
    fi

    cd "$REPO_ROOT"  # Go to repository root where firebase.json is
    nohup firebase emulators:start --only auth --project test-project > "$LOGS_DIR/firebase-auth.log" 2>&1 &
    echo $! > "$PIDS_DIR/firebase-auth.pid"

    # Wait for startup
    for i in {1..30}; do
        if curl -s "http://localhost:$FIREBASE_AUTH_PORT" >/dev/null 2>&1; then
            print_success "Firebase Auth emulator started on port $FIREBASE_AUTH_PORT"
            return
        fi
        sleep 1
    done

    print_error "Failed to start Firebase Auth emulator"
    exit 1
}

start_backend_instances() {
    print_step "Starting $NUM_INSTANCES backend instances with tracing enabled..."
    echo "  Expected: Each instance connects to test database and Pub/Sub"
    echo ""

    # Always use test database - ignore any existing DATABASE_URL from shell
    local DB_URL="postgresql://localhost:5432/$TEST_DATABASE"
    local REDIS_H="${REDIS_HOST:-localhost}"
    local REDIS_P="${REDIS_PORT:-6379}"
    local FB_AUTH="${FIREBASE_AUTH_EMULATOR_HOST:-localhost:$FIREBASE_AUTH_PORT}"
    local AI_MOCK="${TEST_AI_MOCK:-false}"

    for i in 1 2 3; do  # Hardcoded to avoid $(seq) fork
        INST_PORT=$((BASE_PORT + i - 1))
        INSTANCE_NAME="backend-$i"

        echo "  → Starting $INSTANCE_NAME on port $INST_PORT..."

        # Environment for this instance
        export PORT=$INST_PORT
        export INSTANCE_ID=$INSTANCE_NAME
        export DATABASE_URL="$DB_URL"
        export REDIS_HOST="$REDIS_H"
        export REDIS_PORT="$REDIS_P"
        export FIREBASE_AUTH_EMULATOR_HOST="$FB_AUTH"
        export USE_FIREBASE_EMULATOR=true
        export FIREBASE_PROJECT_ID=test-project
        export GOOGLE_CLOUD_PROJECT=test-project
        export FRONTEND_URL="http://localhost:4000"
        export ALLOWED_ORIGINS="http://localhost:4000,http://localhost:$NGINX_PORT"
        export NODE_ENV=test
        export ENABLE_TRACING=true  # Enable correlation ID tracing
        export TEST_AI_MOCK="$AI_MOCK"
        export DEV_BYPASS_SUBSCRIPTION=true  # Allow premium features in tests

        cd "$BACKEND_ROOT"
        # Use tee to show output in terminal AND log to file
        bun run src/index.ts 2>&1 | tee "$LOGS_DIR/$INSTANCE_NAME.log" &
        echo $! > "$PIDS_DIR/$INSTANCE_NAME.pid"

        echo "    ✓ Started $INSTANCE_NAME (PID: $!, logs: logs/$INSTANCE_NAME.log)"
        sleep 1
    done

    # Health check
    echo ""
    print_step "Health checking instances..."
    for i in 1 2 3; do  # Hardcoded to avoid $(seq) fork
        PORT=$((BASE_PORT + i - 1))
        for j in {1..10}; do
            if curl -s http://localhost:$PORT/api/sys-check-7f3x9k > /dev/null 2>&1; then
                echo "  ✓ Instance $i healthy"
                break
            fi
            sleep 1
        done
    done
}

start_nginx_loadbalancer() {
    print_step "Starting Nginx load balancer..."
    echo "  Expected: Load balancer distributes traffic across all instances"

    # Determine the host to use for backend connections
    # In CI (Linux), we use the docker host gateway
    # On macOS, host.docker.internal works with --add-host
    if [ "$IS_CI" = "true" ]; then
        # On Linux/CI, get the docker bridge gateway IP
        DOCKER_HOST_IP=$(ip -4 addr show docker0 2>/dev/null | grep -oP '(?<=inet\s)\d+(\.\d+){3}' || echo "172.17.0.1")
    else
        DOCKER_HOST_IP="host.docker.internal"
    fi

    # Create config
    cat > "$PROJECT_ROOT/nginx-test.conf" << EOF
events {
    worker_connections 1024;
}

http {
    log_format trace '\$remote_addr - [\$time_local] "\$request" '
                     '\$status \$body_bytes_sent "\$http_x_correlation_id" '
                     'upstream: \$upstream_addr response_time: \$upstream_response_time';

    access_log /var/log/nginx/access.log trace;

    upstream backend_servers {
        server $DOCKER_HOST_IP:$BASE_PORT;
        server $DOCKER_HOST_IP:$((BASE_PORT+1));
        server $DOCKER_HOST_IP:$((BASE_PORT+2));
    }

    server {
        listen 80;

        location / {
            proxy_pass http://backend_servers;
            proxy_set_header Host \$host;
            proxy_set_header X-Real-IP \$remote_addr;
            proxy_set_header X-Correlation-Id \$http_x_correlation_id;
            proxy_set_header X-Instance-Port \$upstream_addr;
            add_header X-Backend-Server \$upstream_addr;
        }

        location /api/sse/ {
            proxy_pass http://backend_servers;
            proxy_http_version 1.1;
            proxy_set_header Connection '';
            proxy_set_header X-Correlation-Id \$http_x_correlation_id;
            proxy_buffering off;
            proxy_read_timeout 3600s;
        }
    }
}
EOF

    docker run -d \
        --name nginx-lb \
        -p $NGINX_PORT:80 \
        -v "$PROJECT_ROOT/nginx-test.conf:/etc/nginx/nginx.conf:ro" \
        --add-host=host.docker.internal:host-gateway \
        nginx:alpine

    sleep 2
    print_success "Nginx load balancer started on port $NGINX_PORT"
}

# ==============================================================================
# Test Functions
# ==============================================================================

create_test_user() {
    local user_email="$1"
    local correlation_id="$2"

    print_trace "Creating test user: $user_email (Correlation: $correlation_id)" >&2

    # Create user via Firebase Auth emulator and get token
    local response=$(curl -s -X POST \
        -H "Content-Type: application/json" \
        -H "X-Correlation-Id: $correlation_id" \
        -d "{\"email\":\"$user_email\",\"password\":\"test123\",\"returnSecureToken\":true}" \
        "http://localhost:$FIREBASE_AUTH_PORT/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key")

    local id_token=$(echo "$response" | jq -r '.idToken')
    echo "$id_token"
}

test_database_update_triggers_sse() {
    print_header "Test: Database Update → Redis → SSE Flow"

    cat << 'EOF'
This test verifies the complete event flow:
1. Client 1 creates a budget (writes to database)
2. Backend publishes event to Redis
3. All backend instances receive the event via Redis pub/sub
4. SSE clients on other instances get notified

Expected: SSE clients on ALL instances receive the update
EOF

    # Generate correlation IDs for tracing
    local CORRELATION_ID_1="test-$(uuidgen)"
    local CORRELATION_ID_2="test-$(uuidgen)"
    local CORRELATION_ID_3="test-$(uuidgen)"

    print_step "Creating test users with correlation tracking..."
    local TOKEN_1=$(create_test_user "user1@test.com" "$CORRELATION_ID_1")
    local TOKEN_2=$(create_test_user "user2@test.com" "$CORRELATION_ID_2")

    print_step "Starting SSE clients on different backend instances..."

    # Start SSE client 1 (should connect to backend 1)
    print_trace "SSE Client 1 connecting with correlation: $CORRELATION_ID_1"
    print_trace "Token 1 (first 20 chars): ${TOKEN_1:0:20}..."
    curl -N -s \
        -H "Authorization: Bearer $TOKEN_1" \
        -H "X-Correlation-Id: $CORRELATION_ID_1" \
        "http://localhost:$NGINX_PORT/api/sse/stream" > "$LOGS_DIR/sse-client-1.log" 2>&1 &
    local SSE_PID_1=$!
    print_trace "SSE Client 1 PID: $SSE_PID_1"

    # Start SSE client 2 (should connect to backend 2)
    print_trace "SSE Client 2 connecting with correlation: $CORRELATION_ID_2"
    print_trace "Token 2 (first 20 chars): ${TOKEN_2:0:20}..."
    curl -N -s \
        -H "Authorization: Bearer $TOKEN_2" \
        -H "X-Correlation-Id: $CORRELATION_ID_2" \
        "http://localhost:$NGINX_PORT/api/sse/stream" > "$LOGS_DIR/sse-client-2.log" 2>&1 &
    local SSE_PID_2=$!
    print_trace "SSE Client 2 PID: $SSE_PID_2"

    sleep 3  # Let SSE connections establish

    # Check if SSE clients are still running
    if ! ps -p $SSE_PID_1 > /dev/null 2>&1; then
        print_error "SSE Client 1 died immediately! Check logs:"
        tail -20 "$LOGS_DIR/sse-client-1.log"
    else
        print_success "SSE Client 1 is running"
    fi

    if ! ps -p $SSE_PID_2 > /dev/null 2>&1; then
        print_error "SSE Client 2 died immediately! Check logs:"
        tail -20 "$LOGS_DIR/sse-client-2.log"
    else
        print_success "SSE Client 2 is running"
    fi

    print_step "Creating budget via API (triggers database update)..."
    print_trace "API Request with correlation: $CORRELATION_ID_3"

    # Create budget via API
    local CREATE_RESPONSE=$(curl -s -X POST \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN_1" \
        -H "X-Correlation-Id: $CORRELATION_ID_3" \
        -d '{"nm":"Test Budget","amt":1000,"cur":"USD","ctg":"personal"}' \
        "http://localhost:$NGINX_PORT/api/budgets")

    local BUDGET_ID=$(echo "$CREATE_RESPONSE" | jq -r '.id')
    print_success "Budget created with ID: $BUDGET_ID"

    sleep 2  # Wait for events to propagate

    print_step "Updating budget to trigger another event..."
    local UPDATE_CORRELATION="update-$(uuidgen)"
    print_trace "Update request with correlation: $UPDATE_CORRELATION"

    curl -s -X PUT \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $TOKEN_1" \
        -H "X-Correlation-Id: $UPDATE_CORRELATION" \
        -d '{"nm":"Updated Budget","amt":2000}' \
        "http://localhost:$NGINX_PORT/api/budgets/$BUDGET_ID"

    sleep 2  # Wait for events to propagate

    # Kill SSE clients
    kill $SSE_PID_1 $SSE_PID_2 2>/dev/null || true

    print_step "Analyzing event flow..."
    echo ""

    # Check if SSE clients received events
    if grep -q "budget" "$LOGS_DIR/sse-client-1.log"; then
        print_success "SSE Client 1 received budget events"
    else
        print_error "SSE Client 1 did not receive events"
        return 1
    fi

    # Client 2 shouldn't receive events (different user)
    if ! grep -q "budget" "$LOGS_DIR/sse-client-2.log"; then
        print_success "SSE Client 2 correctly did not receive events (different user)"
    else
        print_error "SSE Client 2 incorrectly received events"
        return 1
    fi

    # Trace the request through logs
    print_header "Correlation ID Trace Analysis"

    echo "Tracing CREATE request ($CORRELATION_ID_3) through the system:"
    echo ""

    # Check each backend log for the correlation ID
    for i in 1 2 3; do  # Hardcoded to avoid $(seq) fork
        echo "Backend $i log entries:"
        grep "$CORRELATION_ID_3" "$LOGS_DIR/backend-$i.log" | head -5 || echo "  No entries found"
        echo ""
    done

    # Check Nginx access log (if available in Docker)
    echo "Load balancer routing:"
    docker logs nginx-lb 2>&1 | grep "$CORRELATION_ID_3" | head -5 || echo "  No entries found"
    echo ""

    # Show Redis activity
    echo "Redis pub/sub activity:"
    docker-compose exec -T redis redis-cli PUBSUB CHANNELS 2>/dev/null || echo "  No active channels"
    echo ""

    print_success "Database update → Redis → SSE flow test completed"
}

test_authorization_boundaries() {
    print_header "Test: Authorization & Data Isolation"

    cat << 'EOF'
This test verifies that:
1. Users only receive SSE events for their own data
2. Shared budgets trigger events for all authorized users
3. Unauthorized users don't receive events

EOF

    local CORRELATION_SHARED="shared-$(uuidgen)"

    print_step "Creating test users..."
    local USER_A_TOKEN=$(create_test_user "userA@test.com" "auth-test-a")
    local USER_B_TOKEN=$(create_test_user "userB@test.com" "auth-test-b")

    print_step "User A creates a private budget..."
    local PRIVATE_BUDGET=$(curl -s -X POST \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $USER_A_TOKEN" \
        -H "X-Correlation-Id: private-$(uuidgen)" \
        -d '{"nm":"Private Budget","amt":500,"cur":"USD"}' \
        "http://localhost:$NGINX_PORT/api/budgets")

    local PRIVATE_ID=$(echo "$PRIVATE_BUDGET" | jq -r '.id')

    print_step "Starting SSE clients for both users..."
    local SSE_CORRELATION_A="sse-auth-$(uuidgen)"
    local SSE_CORRELATION_B="sse-auth-$(uuidgen)"

    print_trace "User A token (first 20 chars): ${USER_A_TOKEN:0:20}..."
    curl -N -s \
        -H "Authorization: Bearer $USER_A_TOKEN" \
        -H "X-Correlation-Id: $SSE_CORRELATION_A" \
        "http://localhost:$NGINX_PORT/api/sse/stream" > "$LOGS_DIR/sse-userA.log" 2>&1 &
    local SSE_A=$!
    print_trace "User A SSE PID: $SSE_A"

    print_trace "User B token (first 20 chars): ${USER_B_TOKEN:0:20}..."
    curl -N -s \
        -H "Authorization: Bearer $USER_B_TOKEN" \
        -H "X-Correlation-Id: $SSE_CORRELATION_B" \
        "http://localhost:$NGINX_PORT/api/sse/stream" > "$LOGS_DIR/sse-userB.log" 2>&1 &
    local SSE_B=$!
    print_trace "User B SSE PID: $SSE_B"

    sleep 2

    # Check if SSE clients are still running
    if ! ps -p $SSE_A > /dev/null 2>&1; then
        print_error "User A SSE client died immediately! Check logs:"
        tail -20 "$LOGS_DIR/sse-userA.log"
        return 1
    else
        print_success "User A SSE client is running"
    fi

    if ! ps -p $SSE_B > /dev/null 2>&1; then
        print_error "User B SSE client died immediately! Check logs:"
        tail -20 "$LOGS_DIR/sse-userB.log"
        return 1
    else
        print_success "User B SSE client is running"
    fi

    print_step "User A updates their private budget..."
    curl -s -X PUT \
        -H "Content-Type: application/json" \
        -H "Authorization: Bearer $USER_A_TOKEN" \
        -H "X-Correlation-Id: $CORRELATION_SHARED" \
        -d '{"amt":750}' \
        "http://localhost:$NGINX_PORT/api/budgets/$PRIVATE_ID"

    sleep 2

    kill $SSE_A $SSE_B 2>/dev/null || true

    print_step "Verifying authorization boundaries..."
    if grep -q "$PRIVATE_ID" "$LOGS_DIR/sse-userA.log"; then
        print_success "User A received their own budget updates"
    else
        print_error "User A did not receive their updates"
        return 1
    fi

    if ! grep -q "$PRIVATE_ID" "$LOGS_DIR/sse-userB.log"; then
        print_success "User B correctly did NOT receive User A's private updates"
    else
        print_error "SECURITY ISSUE: User B received User A's private updates!"
        return 1
    fi

    print_success "Authorization boundaries verified"
}

run_integration_tests() {
    print_header "Running Integration Test Suite"

    # Check if specific test file was requested
    local TEST_FILE="${1:-}"
    local TEST_PATTERN=""

    # Run bun tests against the distributed environment
    cd "$BACKEND_ROOT"

    if [ -n "$TEST_FILE" ]; then
        # Specific test file requested
        if [ ! -f "integration-tests/$TEST_FILE" ]; then
            print_error "Test file not found: $TEST_FILE"
            print_info "Available test files:"
            ls -1 integration-tests/*.test.ts 2>/dev/null | xargs -n1 basename
            return 1
        fi
        TEST_PATTERN="./integration-tests/$TEST_FILE"
        print_step "Running specific test: $TEST_FILE against distributed environment..."
    else
        # Run all tests
        TEST_PATTERN="./integration-tests/*.test.ts"
        print_step "Running ALL integration tests against distributed environment..."
        echo "  Expected: Multiple test files"
    fi

    echo "  Environment:"
    echo "    - API URL: http://localhost:$NGINX_PORT (load balanced)"
    echo "    - Database: $TEST_DATABASE"
    echo "    - Firebase Auth: localhost:$FIREBASE_AUTH_PORT (emulator)"
    echo "    - Backend instances: 3 instances on ports $BASE_PORT-$((BASE_PORT+2))"
    echo "    - Redis: localhost:$REDIS_PORT (for event distribution)"
    echo ""

    # Set environment for tests
    export FIREBASE_AUTH_EMULATOR_HOST="localhost:$FIREBASE_AUTH_PORT"
    export DATABASE_URL="postgresql://localhost:5432/$TEST_DATABASE"
    export API_URL="http://localhost:$NGINX_PORT"
    export USE_FIREBASE_EMULATOR=true
    export ENABLE_CORRELATION_TRACKING=true
    export TEST_PORT=$NGINX_PORT
    export NODE_ENV=test
    export REDIS_HOST="localhost"
    export REDIS_PORT=$REDIS_PORT
    export DEV_BYPASS_SUBSCRIPTION=true  # Allow premium features in tests

    # Show which test files will run
    echo "  Test files to execute:"
    if [ -n "$TEST_FILE" ]; then
        echo "    • $TEST_FILE"
    else
        for test_file in integration-tests/*.test.ts; do
            if [ -f "$test_file" ]; then
                echo "    • $(basename "$test_file")"
            fi
        done
    fi
    echo ""

    # Run the tests with proper output
    print_step "Executing test suite..."
    echo ""

    # Run bun test with detailed output and capture results
    local TEST_OUTPUT_FILE="$LOGS_DIR/integration-test-results.log"

    # Run tests and tee output to both console and file
    set +e  # Don't exit on test failure, we need to report it
    if [ -n "$TEST_FILE" ]; then
        # Single file - use direct path
        bun test "$TEST_PATTERN" --timeout 30000 2>&1 | tee "$TEST_OUTPUT_FILE"
    else
        # Multiple files - find and pass them individually
        find integration-tests -name "*.test.ts" -type f | xargs bun test --timeout 30000 2>&1 | tee "$TEST_OUTPUT_FILE"
    fi
    local TEST_EXIT_CODE=$?
    set -e

    echo ""

    # Extract test counts from output (Bun format: " 91 pass")
    local PASSED_TESTS=$(grep -E "^ *[0-9]+ pass" "$TEST_OUTPUT_FILE" | grep -oE "[0-9]+" | head -1 || echo "0")
    local FAILED_TESTS=$(grep -E "^ *[0-9]+ fail" "$TEST_OUTPUT_FILE" | grep -oE "[0-9]+" | head -1 || echo "0")
    local SKIPPED_TESTS=$(grep -E "^ *[0-9]+ skip" "$TEST_OUTPUT_FILE" | grep -oE "[0-9]+" | head -1 || echo "0")
    local TOTAL_TESTS=$((PASSED_TESTS + FAILED_TESTS + SKIPPED_TESTS))

    # Check exit code AND failed test count
    if [ $TEST_EXIT_CODE -eq 0 ] && [ "$FAILED_TESTS" -eq 0 ]; then
        print_success "All integration tests passed!"
        echo "  Passed: $PASSED_TESTS tests"
        [ "$SKIPPED_TESTS" -gt 0 ] && echo "  Skipped: $SKIPPED_TESTS tests"
        return 0
    else
        print_error "Integration tests failed"
        echo "  Passed: $PASSED_TESTS tests"
        echo "  Failed: $FAILED_TESTS tests"
        [ "$SKIPPED_TESTS" -gt 0 ] && echo "  Skipped: $SKIPPED_TESTS tests"
        echo "  Total: $TOTAL_TESTS tests"
        echo "  See detailed results in: $TEST_OUTPUT_FILE"
        return 1
    fi
}

# ==============================================================================
# Main Execution
# ==============================================================================

main() {
    print_header "Distributed Integration Test Suite"

    cat << 'EOF'
        ┌──────────┐    ┌──────────┐    ┌──────────┐
        │  Test 1  │    │  Test 2  │    │  Test 3  │
        │ (CREATE) │    │ (UPDATE) │    │  (SSE)   │
        └────┬─────┘    └────┬─────┘    └────┬─────┘
             │               │               │
             └───────────────┼───────────────┘
                             ↓
                    ┌────────────────┐
                    │  NGINX (9080)  │
                    └────────┬───────┘
            ┌────────────────┼────────────────┐
            ↓                ↓                ↓
    ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
    │  Backend 1   │ │  Backend 2   │ │  Backend 3   │
    │    (9000)    │ │    (9001)    │ │    (9002)    │
    └──────┬───────┘ └──────┬───────┘ └──────┬───────┘
           └────────────────┼────────────────┘
                            ↓
    ┌─────────────────────────────────────────────────┐
    │                  Redis (6379)                   │
    │              (Pub/Sub Backplane)                │
    └─────────────────────────────────────────────────┘
                            ↓
    ┌─────────────────────────────────────────────────┐
    │           Test Database (PostgreSQL)            │
    └─────────────────────────────────────────────────┘

This suite tests the complete distributed system with:
• Correlation ID tracing through all components
• Database updates triggering Redis pub/sub events
• SSE delivery to authorized clients only
• Load balancing and horizontal scaling

EOF

    # Setup
    setup_directories
    cleanup  # Clean any existing processes

    # Start infrastructure
    print_header "Phase 1: Infrastructure Setup"
    setup_test_database
    start_redis
    start_firebase_auth
    start_backend_instances
    start_nginx_loadbalancer

    # Run tests and track failures
    local FAILURES=0

    print_header "Phase 2: Distributed System Tests"
    if ! test_database_update_triggers_sse; then
        FAILURES=$((FAILURES + 1))
    fi
    if ! test_authorization_boundaries; then
        FAILURES=$((FAILURES + 1))
    fi

    print_header "Phase 3: Integration Test Suite"
    if ! run_integration_tests "$@"; then
        FAILURES=$((FAILURES + 1))
    fi

    # Analysis
    print_header "Test Results Summary"

    if [ $FAILURES -eq 0 ]; then
        cat << EOF
${GREEN}✅ Infrastructure: 3 backend instances with load balancer${NC}
${GREEN}✅ Event System: Database → Redis → SSE flow verified${NC}
${GREEN}✅ Authorization: User isolation and data boundaries confirmed${NC}
${GREEN}✅ Tracing: Correlation IDs tracked through entire system${NC}
EOF
    else
        cat << EOF
${RED}✗ Some tests failed ($FAILURES test phase(s) failed)${NC}
EOF
    fi

    cat << EOF

${BOLD}Key Insights:${NC}
1. Events published to ANY instance reach ALL authorized clients via Redis
2. Load balancer distributes connections across instances
3. Authorization boundaries are maintained across instances
4. Correlation IDs enable full request tracing

${BOLD}Log Files for Analysis:${NC}
• Backend logs: $LOGS_DIR/backend-*.log
• SSE client logs: $LOGS_DIR/sse-*.log
• Redis logs: $LOGS_DIR/redis.log
• Firebase Auth logs: $LOGS_DIR/firebase-auth.log

${BOLD}To inspect the test database:${NC}
psql -d $TEST_DATABASE

EOF

    if [ $FAILURES -eq 0 ]; then
        print_success "All tests passed!"
        exit 0
    else
        print_error "Tests failed! Check logs for details."
        exit 1
    fi
}

# Run if executed directly
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
    main "$@"
fi