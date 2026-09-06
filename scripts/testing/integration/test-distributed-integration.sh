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

# HTTP/2 test mode. Set USE_HTTP2=1 to start each backend with the
# dual-protocol listener: HTTP/1.1 for probes/nginx and h2c for direct
# protocol-specific checks. Default is HTTP/1.1, the current production path.
#
# Same env var name the staging Cloud Run service uses when var.use_http2 is
# true, so behavior is consistent between local integration tests and staging.
USE_HTTP2="${USE_HTTP2:-0}"
if [ "$USE_HTTP2" != "0" ] && [ "$USE_HTTP2" != "1" ]; then
    echo "USE_HTTP2 must be '0' or '1' (got: $USE_HTTP2)"
    exit 1
fi
if [ "$USE_HTTP2" = "1" ]; then
    echo "Running in dual HTTP/1.1 + h2c test mode"
fi

# Paths
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$( cd "$SCRIPT_DIR/../../.." && pwd )"  # /Users/j/eb/src/my-eb-app
BACKEND_ROOT="$REPO_ROOT/apps/backend"
PROJECT_ROOT="$REPO_ROOT/scripts/testing"  # For logs/pids
LOGS_DIR="$PROJECT_ROOT/logs"
PIDS_DIR="$PROJECT_ROOT/.pids"

# PostgreSQL binaries are expected in PATH (Homebrew on macOS, system on Linux/CI)
POSTGRES_BIN=""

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
    # Trace messages are suppressed for clean output
    # Uncomment for debugging: echo -e "${MAGENTA}[TRACE]${NC} $1"
    :
}

curl_supports_h2c_prior_knowledge() {
    curl --help all 2>/dev/null | grep -q -- '--http2-prior-knowledge'
}

probe_backend_health() {
    local port="$1"

    # HTTP/1.1 is always required, including USE_HTTP2=1, because Cloud Run
    # startup/liveness probes still use HTTP/1.1 against an h2c-enabled service.
    if ! curl -s "http://localhost:$port/api/sys-check-7f3x9k" > /dev/null 2>&1; then
        return 1
    fi

    # In dual mode, also prove h2c works before the integration tests start.
    # If local curl lacks h2c support, direct node:http2 integration tests still
    # exercise the protocol path.
    if [ "$USE_HTTP2" = "1" ] && curl_supports_h2c_prior_knowledge; then
        if ! curl -s --http2-prior-knowledge "http://localhost:$port/api/sys-check-7f3x9k" > /dev/null 2>&1; then
            return 1
        fi
    fi

    return 0
}

print_test_header() {
    local test_name="$1"
    local display_name="$test_name"

    # Only convert if it's a .test.ts filename
    if [[ "$test_name" == *.test.ts ]]; then
        # Remove .test.ts extension
        display_name="${test_name%.test.ts}"
        # Convert kebab-case to Title Case (with LC_ALL=C to avoid UTF-8 issues)
        display_name=$(echo "$display_name" | sed 's/-/ /g' | LC_ALL=C awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)}1')
        # Fix known acronyms (BSD sed compatible - use word boundaries via spaces/start/end)
        display_name=$(echo " $display_name " | sed 's/ Ai / AI /g; s/ Sse / SSE /g; s/ Api / API /g; s/ Crud / CRUD /g; s/ Ocr / OCR /g' | sed 's/^ //; s/ $//')
    fi

    echo ""
    echo -e "${BOLD}${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${BOLD}${YELLOW}  TEST: ${display_name}${NC}"
    echo -e "${BOLD}${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
}

print_test_result() {
    local test_name="$1"
    local exit_code="$2"
    local display_name="$test_name"

    # Only convert if it's a .test.ts filename
    if [[ "$test_name" == *.test.ts ]]; then
        # Remove .test.ts extension
        display_name="${test_name%.test.ts}"
        # Convert kebab-case to Title Case (with LC_ALL=C to avoid UTF-8 issues)
        display_name=$(echo "$display_name" | sed 's/-/ /g' | LC_ALL=C awk '{for(i=1;i<=NF;i++) $i=toupper(substr($i,1,1)) substr($i,2)}1')
        # Fix known acronyms (BSD sed compatible - use word boundaries via spaces/start/end)
        display_name=$(echo " $display_name " | sed 's/ Ai / AI /g; s/ Sse / SSE /g; s/ Api / API /g; s/ Crud / CRUD /g; s/ Ocr / OCR /g' | sed 's/^ //; s/ $//')
    fi

    echo ""
    if [ "$exit_code" -eq 0 ]; then
        echo -e "${BOLD}${GREEN}✓ PASS: ${display_name}${NC}"
    else
        echo -e "${BOLD}${RED}✗ FAIL: ${display_name}${NC}"
    fi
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
        cd "$REPO_ROOT" 2>/dev/null && docker-compose -f "$REPO_ROOT/docker-compose.local.yml" down 2>/dev/null || true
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

    # Use the E2E reset helper because repository policy forbids invoking the
    # local dev reset script from automation. The helper defaults to the E2E DB
    # but accepts an isolated database override for this integration harness.
    local RESET_SCRIPT="$REPO_ROOT/scripts/database/e2e/reset-e2e-db.sh"
    local RESET_LOG="$LOGS_DIR/test-db-reset.log"

    if [ ! -f "$RESET_SCRIPT" ]; then
        print_error "Reset script not found: $RESET_SCRIPT"
        exit 1
    fi

    # Redirect stdin to /dev/null to prevent interactive prompts from blocking.
    # Disable `set -e` briefly so failures can print the reset log tail.
    set +e
    E2E_DATABASE_NAME="$TEST_DATABASE" "$RESET_SCRIPT" < /dev/null > "$RESET_LOG" 2>&1
    local reset_status=$?
    set -e

    if [ $reset_status -ne 0 ]; then
        print_error "Failed to set up test database"
        if [ -f "$RESET_LOG" ]; then
            tail -80 "$RESET_LOG"
        fi
        exit 1
    fi

    print_success "Test database ready: $TEST_DATABASE"
}

# ==============================================================================
# Start Infrastructure
# ==============================================================================

start_redis() {
    print_step "Starting Redis..."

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
    docker-compose -f "$REPO_ROOT/docker-compose.local.yml" up -d redis > "$LOGS_DIR/redis.log" 2>&1

    # Wait for Redis to be healthy
    for i in {1..30}; do
        if docker-compose -f "$REPO_ROOT/docker-compose.local.yml" exec -T redis redis-cli ping >/dev/null 2>&1; then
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
    nohup firebase emulators:start --only auth --project your-firebase-app > "$LOGS_DIR/firebase-auth.log" 2>&1 &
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
    print_step "Starting $NUM_INSTANCES backend instances..."

    # Always use test database - ignore any existing DATABASE_URL from shell
    local DB_URL="postgresql://localhost:5432/$TEST_DATABASE"
    local REDIS_H="${REDIS_HOST:-localhost}"
    local REDIS_P="${REDIS_PORT:-6379}"
    local FB_AUTH="${FIREBASE_AUTH_EMULATOR_HOST:-localhost:$FIREBASE_AUTH_PORT}"
    local AI_MOCK="${TEST_AI_MOCK:-false}"

    for i in 1 2 3; do  # Hardcoded to avoid $(seq) fork
        INST_PORT=$((BASE_PORT + i - 1))
        INSTANCE_NAME="backend-$i"

        # Environment for this instance
        export PORT=$INST_PORT
        export INSTANCE_ID=$INSTANCE_NAME
        export DATABASE_URL="$DB_URL"
        export REDIS_HOST="$REDIS_H"
        export REDIS_PORT="$REDIS_P"
        export FIREBASE_AUTH_EMULATOR_HOST="$FB_AUTH"
        export USE_FIREBASE_EMULATOR=true
        export FIREBASE_PROJECT_ID=your-firebase-app
        export GOOGLE_CLOUD_PROJECT=your-firebase-app
        export FRONTEND_URL="http://localhost:4000"
        export ALLOWED_ORIGINS="http://localhost:4000,http://localhost:$NGINX_PORT"
        export NODE_ENV=test
        export ENABLE_TRACING=true  # Enable correlation ID tracing
        export TEST_AI_MOCK="$AI_MOCK"
        export DEV_BYPASS_SUBSCRIPTION=false  # Tests must explicitly grant premium via db.grantPremiumByFirebaseUid()
        export DB_POOL_SIZE=50  # Larger pool for parallel test execution
        export USE_HTTP2="$USE_HTTP2"  # 0 (Bun.serve) | 1 (dual HTTP/1.1 + h2c listener)
        # Support desk (support-user-api.test.ts): NODE_ENV=test keeps bun from
        # loading apps/backend/.env.local, so the two dev placeholders it carries
        # are exported here. The filesystem storage driver serves attachment
        # uploads and streams (the e2e harness uses the same driver); the team
        # address makes the after-commit team email run and, with no Resend key,
        # fail into a recorded email_sent event, which is what the suite asserts.
        export RECEIPT_STORAGE_DIR="$LOGS_DIR/object-storage"
        export SUPPORT_TEAM_EMAIL="support-desk@example.com"
        # The staff API's key (support-staff-api.test.ts): requireAdminKey
        # fails closed, so without this every /api/admin/support request is
        # 401 and the suite cannot reach the chain behind it. The same dev
        # placeholder .env.local carries; not a secret.
        export ADMIN_API_KEY="local-dev-admin-key"  # pragma: allowlist secret

        cd "$BACKEND_ROOT"
        # Run backend and log to file (no terminal output for clean display)
        bun run src/index.ts > "$LOGS_DIR/$INSTANCE_NAME.log" 2>&1 &
        echo $! > "$PIDS_DIR/$INSTANCE_NAME.pid"
        sleep 1
    done

    # Wait for backends to become healthy (up to 30 seconds each)
    local all_healthy=true
    for i in 1 2 3; do
        PORT=$((BASE_PORT + i - 1))
        local healthy=false
        for j in {1..30}; do
            if probe_backend_health "$PORT"; then
                healthy=true
                break
            fi
            sleep 1
        done
        if [ "$healthy" = false ]; then
            print_warning "Backend $i (port $PORT) not responding after 30s"
            all_healthy=false
        fi
    done

    if [ "$all_healthy" = true ]; then
        print_success "Backend instances started"
    else
        print_warning "Some backend instances may not be healthy - proceeding anyway"
    fi
}

start_nginx_loadbalancer() {
    print_step "Starting Nginx load balancer..."

    # Determine the host to use for backend connections
    # In CI (Linux), we use the docker host gateway
    # On macOS, host.docker.internal works with --add-host
    if [ "$IS_CI" = "true" ]; then
        # On Linux/CI, get the docker bridge gateway IP
        DOCKER_HOST_IP=$(ip -4 addr show docker0 2>/dev/null | grep -oP '(?<=inet\s)\d+(\.\d+){3}' || echo "172.17.0.1")
    else
        DOCKER_HOST_IP="host.docker.internal"
    fi

    # Generate config from shared template using envsubst
    export BACKEND_HOST="$DOCKER_HOST_IP"
    export BACKEND_PORT_1="$BASE_PORT"
    export BACKEND_PORT_2="$((BASE_PORT+1))"
    export BACKEND_PORT_3="$((BASE_PORT+2))"
    export NGINX_LISTEN_PORT="80"

    envsubst '${BACKEND_HOST} ${BACKEND_PORT_1} ${BACKEND_PORT_2} ${BACKEND_PORT_3} ${NGINX_LISTEN_PORT}' \
        < "$REPO_ROOT/nginx.local.conf" \
        > "$PROJECT_ROOT/nginx-test.conf"

    # In dual HTTP/2 mode, nginx intentionally remains HTTP/1.1 upstream.
    # Open-source nginx cannot proxy h2c upstream, and Cloud Run probes are
    # HTTP/1.1 even when the service port is h2c. The broad distributed suite
    # therefore exercises HTTP/1.1 LB/probe parity, while protocol-specific
    # integration tests connect directly to backend-1 over h2c.
    if [ "$USE_HTTP2" = "1" ]; then
        print_info "USE_HTTP2=1: nginx remains HTTP/1.1 upstream; h2c validation is direct-to-backend."
    fi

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
# Test Result Tracking
# ==============================================================================

# Global counters for accurate reporting
PHASE2_PASSED=0
PHASE2_FAILED=0
PHASE3_PASSED=0
PHASE3_FAILED=0
PHASE3_FILES_RUN=0
PHASE3_FILES_FAILED=0

# Minimum expected tests - fail if we run fewer (catches silent failures)
# Update this when adding/removing test files
MIN_EXPECTED_TESTS=150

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

    print_success "Database update → Redis → SSE flow test completed"
}

test_authorization_boundaries() {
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
        print_step "Running test: $TEST_FILE"
    else
        # Run all tests
        TEST_PATTERN="./integration-tests/*.test.ts"
        print_step "Running integration tests..."
    fi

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
    export DEV_BYPASS_SUBSCRIPTION=false  # Tests must explicitly grant premium via db.grantPremiumByFirebaseUid()
    export ADMIN_API_KEY="local-dev-admin-key"  # pragma: allowlist secret (the dev placeholder the instances above were given; support-staff-api.test.ts)

    # Run bun test with detailed output and capture results
    local TEST_OUTPUT_FILE="$LOGS_DIR/integration-test-results.log"
    local TEST_EXIT_CODE=0

    # Clear the output file
    > "$TEST_OUTPUT_FILE"

    set +e  # Don't exit on test failure, we need to report it

    if [ -n "$TEST_FILE" ]; then
        # Single file - use direct path
        print_test_header "$TEST_FILE"
        local file_output
        file_output=$(bun test "$TEST_PATTERN" --timeout 60000 2>&1)
        local file_exit=$?
        echo "$file_output" | tee -a "$TEST_OUTPUT_FILE"
        print_test_result "$TEST_FILE" $file_exit

        # Parse this file's results and accumulate
        parse_and_accumulate_results "$file_output" "$file_exit" "$TEST_FILE"
    else
        # Multiple files - run each with a clear header
        for test_file in integration-tests/*.test.ts; do
            if [ -f "$test_file" ]; then
                local filename=$(basename "$test_file")
                print_test_header "$filename"

                local file_output
                file_output=$(bun test "$test_file" --timeout 60000 2>&1)
                local file_exit=$?
                echo "$file_output" | tee -a "$TEST_OUTPUT_FILE"
                print_test_result "$filename" $file_exit

                # Parse this file's results and accumulate
                parse_and_accumulate_results "$file_output" "$file_exit" "$filename"

                if [ $file_exit -ne 0 ]; then
                    TEST_EXIT_CODE=1
                fi
            fi
        done
    fi

    set -e

    echo ""

    # Return success only if no failures
    if [ "$PHASE3_FAILED" -eq 0 ] && [ $TEST_EXIT_CODE -eq 0 ]; then
        return 0
    else
        return 1
    fi
}

# Parse test output and accumulate results
# This ensures every test file's results are counted, even if it crashes
parse_and_accumulate_results() {
    local output="$1"
    local exit_code="$2"
    local filename="$3"

    PHASE3_FILES_RUN=$((PHASE3_FILES_RUN + 1))

    # Extract pass/fail counts from this file's output
    # Bun format: " X pass" and " Y fail" on separate lines
    local file_passed=$(echo "$output" | grep -oE "[0-9]+ pass" | awk '{sum += $1} END {print sum+0}')
    local file_failed=$(echo "$output" | grep -oE "[0-9]+ fail" | awk '{sum += $1} END {print sum+0}')
    local file_total=$((file_passed + file_failed))

    # FAIL-SAFE: Multiple validation checks
    local validation_failed=false

    # Check 1: Exit code says failure but we parsed no failures
    if [ "$exit_code" -ne 0 ] && [ "$file_failed" -eq 0 ]; then
        print_warning "  $filename: Exit code $exit_code but no failures parsed"
        validation_failed=true
    fi

    # Check 2: Exit code says success but we parsed failures
    if [ "$exit_code" -eq 0 ] && [ "$file_failed" -gt 0 ]; then
        print_warning "  $filename: Exit code 0 but $file_failed failures parsed"
        validation_failed=true
    fi

    # Check 3: No tests found at all (file didn't run properly)
    if [ "$file_total" -eq 0 ]; then
        print_warning "  $filename: No test results found in output"
        validation_failed=true
    fi

    # FAIL-SAFE: If validation failed, count as failure
    if [ "$validation_failed" = true ]; then
        print_error "  $filename: VALIDATION FAILED - counting as 1 failure (fail-safe)"
        file_failed=$((file_failed + 1))
        PHASE3_FILES_FAILED=$((PHASE3_FILES_FAILED + 1))
    elif [ "$exit_code" -ne 0 ]; then
        PHASE3_FILES_FAILED=$((PHASE3_FILES_FAILED + 1))
    fi

    # Accumulate into global counters
    PHASE3_PASSED=$((PHASE3_PASSED + file_passed))
    PHASE3_FAILED=$((PHASE3_FAILED + file_failed))
}


# ==============================================================================
# Main Execution
# ==============================================================================

main() {
    print_header "Distributed Integration Test Suite"
    local RUNNING_SPECIFIC_TEST=false
    if [ "$#" -gt 0 ]; then
        RUNNING_SPECIFIC_TEST=true
    fi

    # Show architecture diagram
    echo -e "${CYAN}"
    cat << 'EOF'
      ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
      │  Client 1   │     │  Client 2   │     │  Client 3   │
      └──────┬──────┘     └──────┬──────┘     └──────┬──────┘
             │       HTTP req and/or SSE conn        │
             ▼                   ▼                   ▼
             └───────────────────┼───────────────────┘
                                 ▼
                   ┌────────────────────────────┐
                   │        NGINX (9080)        │
                   │ (LB + Cloud Armor in prod) │
                   └─────────────┬──────────────┘
             ┌───────────────────┼───────────────────┐
             ▼                   ▼                   ▼
      ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
      │  Backend 1  │     │  Backend 2  │     │  Backend 3  │
      │   (9000)    │     │   (9001)    │     │   (9002)    │
      └──────┬──────┘     └──────┬──────┘     └──────┬──────┘
      ┌──────┴───────────────────┴───────────────────┴──────┐
      |         ┌──────────┐           ┌┄┄┄┄┄┄┄┄┄┄┄┄┐       │
      |    R    │ FB Auth  │           ┊  Vertex AI ┊   M   │
      |    E    └──────────┘           └┄┄┄┄┄┄┄┄┄┄┄┄┘   O   │
      |    A    ┌──────────┐           ┌┄┄┄┄┄┄┄┄┄┄┄┄┐   C   │
      |    L    │ Postgres │           ┊ Vision API ┊   K   │
      |         └──────────┘           └┄┄┄┄┄┄┄┄┄┄┄┄┘   E   │
      |         ┌──────────┐           ┌┄┄┄┄┄┄┄┄┄┄┄┄┐   D   │
      |         │  Redis   │─────┐     ┊   NL API   ┊       │
      |         └──────────┘     │     └┄┄┄┄┄┄┄┄┄┄┄┄┘       │
      └──────────────────────────┼──────────────────────────┘
                             broadcast
                ┌────────────────┼────────────────┐
                ▼                ▼                ▼
            Backend 1        Backend 2        Backend 3
                ▼                ▼                ▼
            SSE push         SSE push         SSE push
            to clients       to clients       to clients
EOF
    echo -e "${NC}"
    echo "This suite tests the complete distributed system with:"
    echo "  • Correlation ID tracing through all components"
    echo "  • Backend writes to PostgreSQL, then publishes event to Redis"
    echo "  • Redis broadcasts events to all backend instances"
    echo "  • Each backend delivers SSE to its connected clients"
    echo "  • Load balancing distributes requests across instances"
    echo "  • AI and moderation APIs are mocked (no external calls)"
    echo ""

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
    print_header "Phase 2: Distributed System Tests"

    print_test_header "Database Update → Redis → SSE Flow"
    if test_database_update_triggers_sse; then
        print_test_result "Database SSE Flow" 0
        PHASE2_PASSED=$((PHASE2_PASSED + 1))
    else
        print_test_result "Database SSE Flow" 1
        PHASE2_FAILED=$((PHASE2_FAILED + 1))
    fi

    print_test_header "Authorization & Data Isolation"
    if test_authorization_boundaries; then
        print_test_result "Authorization Boundaries" 0
        PHASE2_PASSED=$((PHASE2_PASSED + 1))
    else
        print_test_result "Authorization Boundaries" 1
        PHASE2_FAILED=$((PHASE2_FAILED + 1))
    fi

    print_header "Phase 3: Integration Test Suite"
    run_integration_tests "$@" || true  # Don't exit, we handle failures in summary

    # Calculate totals
    local TOTAL_PASSED=$((PHASE2_PASSED + PHASE3_PASSED))
    local TOTAL_FAILED=$((PHASE2_FAILED + PHASE3_FAILED))
    local TOTAL_TESTS=$((TOTAL_PASSED + TOTAL_FAILED))

    # Analysis
    print_header "Test Results Summary"

    echo ""
    echo -e "${BOLD}Phase 2: Distributed System Tests${NC}"
    echo "  Passed: $PHASE2_PASSED / 2"
    echo "  Failed: $PHASE2_FAILED"
    echo ""
    echo -e "${BOLD}Phase 3: Integration Test Suite${NC}"
    echo "  Test files run: $PHASE3_FILES_RUN"
    echo "  Test files failed: $PHASE3_FILES_FAILED"
    echo "  Individual tests passed: $PHASE3_PASSED"
    echo "  Individual tests failed: $PHASE3_FAILED"
    echo ""
    echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${BOLD}TOTALS${NC}"
    echo "  Passed: $TOTAL_PASSED"
    echo "  Failed: $TOTAL_FAILED"
    echo "  Total:  $TOTAL_TESTS"
    echo ""

    # FAIL-SAFE: Validate minimum expected tests
    if [ "$RUNNING_SPECIFIC_TEST" = false ] && [ $TOTAL_TESTS -lt $MIN_EXPECTED_TESTS ]; then
        echo -e "${RED}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
        echo -e "${RED}${BOLD}⚠ FAIL-SAFE TRIGGERED${NC}"
        echo -e "${RED}  Only $TOTAL_TESTS tests ran, but expected at least $MIN_EXPECTED_TESTS${NC}"
        echo -e "${RED}  This suggests tests failed to run properly (infrastructure issue, crash, etc.)${NC}"
        echo -e "${RED}  Treating this as a FAILURE to prevent deploying untested code.${NC}"
        echo ""
        echo "Log files available in: $LOGS_DIR/"
        exit 1
    fi

    if [ $TOTAL_FAILED -eq 0 ]; then
        echo -e "${GREEN}${BOLD}✓ All $TOTAL_TESTS tests passed!${NC}"
    else
        echo -e "${RED}${BOLD}✗ $TOTAL_FAILED of $TOTAL_TESTS tests failed${NC}"
        echo ""
        echo "Log files available in: $LOGS_DIR/"
        exit 1
    fi
}

# Run if executed directly
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
    main "$@"
fi
