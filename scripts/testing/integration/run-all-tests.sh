#!/bin/bash

# Run All Integration Tests
# This script runs individual test suites or all tests

set -euo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
BACKEND_DIR="$SCRIPT_DIR/.."

# Check if test server is running
check_server() {
    local port=${PORT:-3456}
    if curl -s "http://localhost:$port/health" >/dev/null 2>&1; then
        return 0
    else
        return 1
    fi
}

# Function to run a specific test suite
run_test() {
    local test_name=$1
    local test_file="${SCRIPT_DIR}/endpoints/${test_name}.test.ts"

    if [ ! -f "$test_file" ]; then
        echo -e "${RED}Test file not found: $test_file${NC}"
        return 1
    fi

    echo -e "${BLUE}Running ${test_name} tests...${NC}"
    cd "$BACKEND_DIR"
    ~/.bun/bin/bun run "$test_file"
}

# Main logic
main() {
    echo "=========================================="
    echo "   API Integration Test Runner"
    echo "=========================================="
    echo ""

    # Check if server is running
    if ! check_server; then
        echo -e "${RED}Error: Test server is not running!${NC}"
        echo "Please run './scripts/test-api-integration.sh' first to start the test server"
        exit 1
    fi

    echo -e "${GREEN}Test server is running${NC}"
    echo ""

    # Parse arguments
    if [ $# -eq 0 ]; then
        # Run all tests
        echo "Running all test suites..."
        cd "$BACKEND_DIR"
        ~/.bun/bin/bun run integration-tests/api-test-suite.ts
    else
        # Run specific test
        case "$1" in
            auth|authentication)
                run_test "auth"
                ;;
            budget|budgets)
                run_test "budgets"
                ;;
            item|items)
                run_test "items"
                ;;
            category|categories)
                run_test "categories"
                ;;
            account|accounts)
                run_test "accounts"
                ;;
            history)
                run_test "history"
                ;;
            sse|realtime)
                run_test "sse"
                ;;
            *)
                echo -e "${YELLOW}Unknown test suite: $1${NC}"
                echo ""
                echo "Available test suites:"
                echo "  auth       - Authentication and authorization tests"
                echo "  budgets    - Budget CRUD and sharing tests"
                echo "  items      - Item and schedule tests"
                echo "  categories - Category management tests"
                echo "  accounts   - Account management tests"
                echo "  history    - History tracking tests"
                echo "  sse        - Real-time updates tests"
                echo ""
                echo "Usage: $0 [test-suite]"
                echo "  Run without arguments to execute all tests"
                exit 1
                ;;
        esac
    fi
}

# Run main function
main "$@"