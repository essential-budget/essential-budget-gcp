#!/bin/bash

# Development Script
# Starts backend, frontend, and Stripe webhook listener for local development

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}  Starting Development Environment${NC}"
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
check_and_kill_port 4000 "frontend"
echo ""

# Check if Stripe CLI is installed
if ! command -v stripe &> /dev/null; then
    echo -e "${YELLOW}⚠️  Stripe CLI is not installed${NC}"
    echo "Install with: brew install stripe/stripe-cli/stripe"
    echo "Continuing without Stripe webhook listener..."
    echo ""
    SKIP_STRIPE=true
else
    SKIP_STRIPE=false

    # Check for existing Stripe webhook listeners
    echo -e "${CYAN}Checking for existing Stripe listeners...${NC}"

    # Check if stripe listen process is running
    if pgrep -f "stripe listen" > /dev/null 2>&1; then
        echo -e "${YELLOW}⚠️  Found existing Stripe webhook listener. Stopping it...${NC}"
        pkill -f "stripe listen" 2>/dev/null || true
        sleep 1
        echo -e "${GREEN}✓ Stripe listener stopped${NC}"
    fi

    # Also check if port 4242 is in use (Stripe CLI's default local port)
    if lsof -Pi :4242 -sTCP:LISTEN -t >/dev/null 2>&1; then
        echo -e "${YELLOW}⚠️  Port 4242 (Stripe CLI) is in use. Clearing...${NC}"
        lsof -Pi :4242 -sTCP:LISTEN -t | xargs kill -9 2>/dev/null || true
        sleep 1
        echo -e "${GREEN}✓ Port 4242 cleared${NC}"
    fi

    echo ""
fi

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
    echo -e "${YELLOW}Shutting down development environment...${NC}"

    # Kill all child processes gracefully
    jobs -p | xargs -r kill 2>/dev/null || true

    # Give processes time to shut down
    sleep 1

    echo -e "${GREEN}Development environment stopped.${NC}"
    exit 0
}

# Trap exit signals to cleanup (only trap INT for Ctrl+C)
trap cleanup INT

echo -e "${CYAN}Starting services:${NC}"
echo "  • Backend (http://localhost:3000)"
echo "  • Frontend (http://localhost:4000)"
if [ "$SKIP_STRIPE" = false ]; then
    echo "  • Stripe Webhook Listener"
fi
echo ""

# Add bun to PATH
export PATH="$HOME/.bun/bin:$PATH"

# Load secrets from macOS Keychain
echo -e "${CYAN}Loading secrets from Keychain...${NC}"

# Track if any secrets are missing
SECRETS_MISSING=false

# Define secrets to load
SECRETS_TO_LOAD=(
    "STRIPE_SECRET_KEY"
    "STRIPE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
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
    echo -e "${YELLOW}   The app may not work fully without all secrets.${NC}"
fi
echo ""

# Start services based on whether Stripe is available
if [ "$SKIP_STRIPE" = false ]; then
    # Start all three services
    $CONCURRENTLY \
        --kill-others \
        --names 'BACKEND,FRONTEND,STRIPE' \
        --prefix-colors 'yellow,cyan,magenta' \
        "cd apps/backend && bun run dev" \
        "cd apps/mobile && bun run dev" \
        "stripe listen --forward-to localhost:3000/api/subscription/webhook"
else
    # Start just backend and frontend
    $CONCURRENTLY \
        --kill-others \
        --names 'BACKEND,FRONTEND' \
        --prefix-colors 'yellow,cyan' \
        "cd apps/backend && bun run dev" \
        "cd apps/mobile && bun run dev"
fi