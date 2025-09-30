#!/bin/bash

# Admin Development Script
# Starts backend and admin frontend for local development

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Starting Admin Development Environment${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""

# Function to check and kill process on port
check_and_kill_port() {
    local PORT=$1
    local SERVICE=$2

    # Check if port is in use
    if lsof -Pi :$PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
        echo -e "${YELLOW}⚠️  Port $PORT is in use. Stopping existing $SERVICE...${NC}"
        # Get PIDs and kill them
        lsof -Pi :$PORT -sTCP:LISTEN -t | xargs kill -9 2>/dev/null || true
        sleep 1
        echo -e "${GREEN}✓ Port $PORT cleared${NC}"
    fi
}

# Check and clear ports
echo -e "${CYAN}Checking ports...${NC}"
check_and_kill_port 3000 "backend"
check_and_kill_port 5173 "admin frontend"
echo ""

# Check if concurrently is available
if ! command -v concurrently &> /dev/null; then
    # Use npx if concurrently isn't globally installed
    CONCURRENTLY="npx concurrently"
else
    CONCURRENTLY="concurrently"
fi

# Track if cleanup has already run
CLEANUP_DONE=false

# Function to cleanup on exit
cleanup() {
    if [ "$CLEANUP_DONE" = true ]; then
        return
    fi
    CLEANUP_DONE=true

    echo ""
    echo -e "${YELLOW}Shutting down admin development environment...${NC}"

    # Kill all child processes gracefully
    jobs -p | xargs -r kill 2>/dev/null || true

    # Give processes time to shut down
    sleep 1

    echo -e "${GREEN}Admin development environment stopped.${NC}"
    exit 0
}

# Trap exit signals to cleanup (only trap INT for Ctrl+C)
trap cleanup INT

echo -e "${CYAN}Starting services:${NC}"
echo "  • Backend API (http://localhost:3000)"
echo "  • Admin Frontend (http://localhost:5173)"
echo ""

# Add bun to PATH
export PATH="$HOME/.bun/bin:$PATH"

# Load secrets from macOS Keychain
echo -e "${CYAN}Loading secrets from Keychain...${NC}"

# Track if any secrets are missing
SECRETS_MISSING=false

# Define secrets to load (admin doesn't need Stripe)
SECRETS_TO_LOAD=(
    "GEMINI_API_KEY"
    "ADMIN_SCHEDULER_DEV_TOKEN"
    "ADMIN_YOUTUBE_API_KEY"
    "ADMIN_REDDIT_CLIENT_SECRET"
    "ADMIN_GOOGLE_CUSTOM_SEARCH_API_KEY"
)

# Load each secret from Keychain
for SECRET_NAME in "${SECRETS_TO_LOAD[@]}"; do
    if SECRET_VALUE=$(security find-generic-password -a "$USER" -s "$SECRET_NAME" -w 2>/dev/null); then
        export "$SECRET_NAME=$SECRET_VALUE"
        echo -e "  ${GREEN}✓${NC} $SECRET_NAME loaded"
    else
        echo -e "  ${YELLOW}⚠️${NC}  $SECRET_NAME not found in Keychain"
        SECRETS_MISSING=true
    fi
done

# Show warning if secrets are missing
if [ "$SECRETS_MISSING" = true ]; then
    echo ""
    echo -e "${YELLOW}⚠️  Some secrets are missing from Keychain${NC}"
    echo -e "${YELLOW}   Run 'npm run setup-secrets' to configure them${NC}"
    echo -e "${YELLOW}   The admin app may not work fully without all secrets.${NC}"
fi
echo ""

# Start backend and admin frontend
$CONCURRENTLY \
    --kill-others \
    --names 'BACKEND,ADMIN' \
    --prefix-colors 'yellow,magenta' \
    "cd apps/backend && bun run dev" \
    "cd apps/admin && bun run dev"