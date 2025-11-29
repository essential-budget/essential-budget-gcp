#!/bin/bash
# ==============================================================================
# Manual Cleanup Script for Integration Test Environment
# ==============================================================================
# Run this if the test script fails to clean up properly (e.g., due to resource limits)
#
# Usage: ./cleanup-test-env.sh
# ==============================================================================

echo "Cleaning up integration test environment..."

# Kill backend processes
pkill -f "bun.*src/index.ts" 2>/dev/null && echo "✓ Killed backend processes" || echo "• No backend processes found"

# Kill Firebase emulator
pkill -f "firebase.*emulators" 2>/dev/null && echo "✓ Killed Firebase emulator" || echo "• No Firebase emulator found"

# Stop and remove nginx container
docker stop nginx-lb 2>/dev/null && echo "✓ Stopped nginx-lb" || echo "• nginx-lb not running"
docker rm nginx-lb 2>/dev/null || true

# Stop docker-compose services
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$( cd "$SCRIPT_DIR/../../.." && pwd )"
cd "$REPO_ROOT" && docker-compose down 2>/dev/null && echo "✓ Stopped docker-compose services" || echo "• No docker-compose services"

# Clean up PID files
PIDS_DIR="$REPO_ROOT/scripts/testing/.pids"
rm -f "$PIDS_DIR"/*.pid 2>/dev/null && echo "✓ Cleaned PID files" || true

echo ""
echo "Cleanup complete. You can now re-run the integration tests."
