#!/bin/bash

# Run integration tests for the backend.
#
# This script is a thin wrapper around `bun test`. It assumes a backend test
# server is already running on $TEST_PORT (default 3456) — see
# test-api-integration.sh and test-distributed-integration.sh for the start
# scripts. It exists for fast iteration: once the server is up, you can re-run
# the suite (or a subset) without paying the start-up cost again.
#
# Usage:
#   ./run-all-tests.sh                 # run every integration test
#   ./run-all-tests.sh <suite>         # run a known suite shortcut (see below)
#   ./run-all-tests.sh <pattern>       # any glob matching integration-tests/<pattern>*.test.ts
#   ./run-all-tests.sh <file>.test.ts  # run a single file by exact name
#
# Suite shortcuts (matched first, before the generic glob):
#   auth         → auth-security.test.ts
#   budgets      → budgets-crud.test.ts
#   items        → items-bulk-operations.test.ts, item-schedule-updates.test.ts
#   accounts     → access-control.test.ts (the closest accounts-shaped coverage)
#   history      → history-findById.test.ts, history-retention.test.ts
#   sse          → sse-*.test.ts
#   plaid        → plaid-*.test.ts (sync, notifications, webhook signature, budget)
#   notifications → notifications.test.ts plus the Plaid notification idempotency
#
# Add new shortcuts by extending the case statement in run_suite() below.

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BACKEND_DIR="$SCRIPT_DIR/../../../apps/backend"
TEST_PORT="${TEST_PORT:-3456}"

check_server() {
    if curl -s "http://localhost:${TEST_PORT}/health" >/dev/null 2>&1; then
        return 0
    fi
    return 1
}

list_available_files() {
    echo -e "${YELLOW}Available test files in apps/backend/integration-tests/:${NC}"
    ls -1 "$BACKEND_DIR/integration-tests"/*.test.ts 2>/dev/null | xargs -n1 basename | sed 's/^/  /'
}

# Resolve a suite name to one or more test files. Returns the space-separated
# list of test paths (relative to BACKEND_DIR) on stdout, or empty if no match.
resolve_suite() {
    local suite="$1"
    case "$suite" in
        auth|authentication)
            echo "integration-tests/auth-security.test.ts"
            ;;
        budget|budgets)
            echo "integration-tests/budgets-crud.test.ts"
            ;;
        item|items)
            echo "integration-tests/items-bulk-operations.test.ts integration-tests/item-schedule-updates.test.ts"
            ;;
        account|accounts|access)
            echo "integration-tests/access-control.test.ts"
            ;;
        history)
            echo "integration-tests/history-findById.test.ts integration-tests/history-retention.test.ts"
            ;;
        sse|realtime)
            # Use a glob; the caller will expand via `ls`.
            cd "$BACKEND_DIR" && ls -1 integration-tests/sse-*.test.ts 2>/dev/null
            ;;
        plaid)
            # All Plaid-touching integration tests, including the notification
            # idempotency tests added with migration 059
            # (see docs/production-incidents/2026-05-07-plaid-notifications-silently-dropped.md)
            # and the status-gate tests added with the lazy-PlaidService fix
            # (see docs/production-incidents/2026-05-07-plaid-sync-gate-shadowed-by-env.md).
            cd "$BACKEND_DIR" && ls -1 integration-tests/plaid-*.test.ts 2>/dev/null
            ;;
        notification|notifications)
            cd "$BACKEND_DIR" && ls -1 integration-tests/notifications.test.ts integration-tests/plaid-notification-idempotency.test.ts 2>/dev/null
            ;;
        *)
            echo ""
            ;;
    esac
}

run_suite() {
    local arg="$1"

    # 1) Try the known-suite shortcut.
    local resolved
    resolved="$(resolve_suite "$arg")"
    if [ -n "$resolved" ]; then
        echo -e "${BLUE}Running suite '${arg}': ${resolved}${NC}"
        cd "$BACKEND_DIR"
        # shellcheck disable=SC2086
        ~/.bun/bin/bun test ${resolved}
        return $?
    fi

    # 2) Try as an exact file name under integration-tests/.
    if [ -f "$BACKEND_DIR/integration-tests/$arg" ]; then
        echo -e "${BLUE}Running file: integration-tests/${arg}${NC}"
        cd "$BACKEND_DIR"
        ~/.bun/bin/bun test "integration-tests/$arg"
        return $?
    fi

    # 3) Try as a glob: integration-tests/<arg>*.test.ts.
    local glob_matches
    glob_matches="$(cd "$BACKEND_DIR" && ls -1 integration-tests/${arg}*.test.ts 2>/dev/null || true)"
    if [ -n "$glob_matches" ]; then
        echo -e "${BLUE}Running glob 'integration-tests/${arg}*.test.ts':${NC}"
        echo "$glob_matches" | sed 's/^/  /'
        cd "$BACKEND_DIR"
        # shellcheck disable=SC2086
        ~/.bun/bin/bun test ${glob_matches}
        return $?
    fi

    echo -e "${RED}No suite, file, or glob matched: ${arg}${NC}"
    echo ""
    list_available_files
    return 1
}

main() {
    echo "=========================================="
    echo "   Backend Integration Test Runner"
    echo "=========================================="
    echo ""

    if ! check_server; then
        echo -e "${RED}Error: Test server is not running on port ${TEST_PORT}.${NC}"
        echo "Start one of:"
        echo "  ./scripts/testing/integration/test-api-integration.sh        (single instance)"
        echo "  ./scripts/testing/integration/test-distributed-integration.sh (3-instance with Redis + nginx)"
        exit 1
    fi

    echo -e "${GREEN}Test server reachable on port ${TEST_PORT}.${NC}"
    echo ""

    if [ $# -eq 0 ]; then
        echo "Running every integration test..."
        cd "$BACKEND_DIR"
        ~/.bun/bin/bun test integration-tests/*.test.ts
        return $?
    fi

    run_suite "$1"
}

main "$@"
