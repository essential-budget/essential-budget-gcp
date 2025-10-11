#!/bin/bash

# Development Script
# Starts backend, frontend, Stripe webhook listener, and Pub/Sub emulator for local development

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

# Configuration
PUBSUB_PORT=8085
FIREBASE_AUTH_PORT=9099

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

# Check and clear all ports before starting
echo -e "${CYAN}Checking and clearing ports...${NC}"

# Kill any leftover processes from previous runs
pkill -f "cloud-pubsub-emulator" 2>/dev/null || true
pkill -f "firebase.*emulators" 2>/dev/null || true
pkill -f "stripe listen" 2>/dev/null || true

check_and_kill_port 3000 "backend"
check_and_kill_port 4000 "frontend"
check_and_kill_port 4242 "Stripe CLI"
check_and_kill_port $PUBSUB_PORT "Pub/Sub emulator"
check_and_kill_port $FIREBASE_AUTH_PORT "Firebase Auth emulator"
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

    # Kill all child processes gracefully (SIGTERM)
    jobs -p | xargs -r kill 2>/dev/null || true

    # Stop Pub/Sub emulator
    pkill -f "cloud-pubsub-emulator" 2>/dev/null || true

    # Stop Firebase Auth emulator
    pkill -f "firebase.*emulators" 2>/dev/null || true

    # Give processes time to shut down gracefully
    sleep 2

    # Force kill any processes that didn't stop (SIGKILL)
    jobs -p | xargs -r kill -9 2>/dev/null || true
    pkill -9 -f "cloud-pubsub-emulator" 2>/dev/null || true
    pkill -9 -f "firebase.*emulators" 2>/dev/null || true

    # Verify all ports are cleared
    for port in 3000 4000 4242 $PUBSUB_PORT $FIREBASE_AUTH_PORT; do
        if lsof -Pi :$port -sTCP:LISTEN -t >/dev/null 2>&1; then
            echo -e "${YELLOW}⚠️  Port $port still in use, force clearing...${NC}"
            lsof -Pi :$port -sTCP:LISTEN -t | xargs kill -9 2>/dev/null || true
        fi
    done

    echo -e "${GREEN}Development environment stopped.${NC}"
    exit 0
}

# Function to start Pub/Sub emulator
start_pubsub_emulator() {
    echo -e "${CYAN}Starting Pub/Sub emulator on port $PUBSUB_PORT...${NC}"

    # Check if already running
    if lsof -Pi :$PUBSUB_PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
        echo -e "${GREEN}✓ Pub/Sub emulator already running${NC}"
        return
    fi

    # Start emulator in background
    nohup gcloud beta emulators pubsub start --host-port=localhost:$PUBSUB_PORT > /dev/null 2>&1 &

    # Wait for startup
    for i in {1..10}; do
        if lsof -Pi :$PUBSUB_PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
            echo -e "${GREEN}✓ Pub/Sub emulator started${NC}"
            return
        fi
        sleep 1
    done

    echo -e "${RED}✗ Failed to start Pub/Sub emulator${NC}"
    exit 1
}

# Function to start Firebase Auth emulator
start_firebase_auth_emulator() {
    echo -e "${CYAN}Starting Firebase Auth emulator on port $FIREBASE_AUTH_PORT...${NC}"

    # Check if already running
    if lsof -Pi :$FIREBASE_AUTH_PORT -sTCP:LISTEN -t >/dev/null 2>&1; then
        echo -e "${GREEN}✓ Firebase Auth emulator already running${NC}"
        return
    fi

    # Start emulator in background (from repo root where firebase.json is)
    nohup firebase emulators:start --only auth --project my-eb-app > /dev/null 2>&1 &

    # Wait for startup
    for i in {1..30}; do
        if curl -s "http://localhost:$FIREBASE_AUTH_PORT" >/dev/null 2>&1; then
            echo -e "${GREEN}✓ Firebase Auth emulator started${NC}"
            return
        fi
        sleep 1
    done

    echo -e "${YELLOW}⚠️  Firebase Auth emulator may not have started${NC}"
    echo -e "${YELLOW}   Continuing anyway...${NC}"
}

# Function to check and start PostgreSQL
start_postgres() {
    echo -e "${CYAN}Checking PostgreSQL...${NC}"

    # Check if postgres is running
    if pgrep -x "postgres" > /dev/null 2>&1; then
        echo -e "${GREEN}✓ PostgreSQL already running${NC}"
        return
    fi

    echo -e "${YELLOW}⚠️  PostgreSQL not running, starting Postgres.app...${NC}"

    # Start Postgres.app
    if ! open -a Postgres 2>/dev/null; then
        echo -e "${RED}✗ Failed to start Postgres.app${NC}"
        echo -e "${RED}   Please install Postgres.app from https://postgresapp.com/${NC}"
        exit 1
    fi

    # Wait for postgres to start (check for process)
    for i in {1..15}; do
        if pgrep -x "postgres" > /dev/null 2>&1; then
            echo -e "${GREEN}✓ PostgreSQL started${NC}"
            # Give it one more second to fully initialize
            sleep 1
            return
        fi
        sleep 1
    done

    echo -e "${RED}✗ PostgreSQL failed to start${NC}"
    echo -e "${RED}   Please check Postgres.app and System Settings > Privacy & Security${NC}"
    exit 1
}

# Trap exit signals to cleanup (INT for Ctrl+C, EXIT for any script termination)
trap cleanup INT EXIT

# Start PostgreSQL first (backend needs this)
start_postgres
echo ""

# Start emulators
echo -e "${CYAN}Starting emulators...${NC}"
start_pubsub_emulator
start_firebase_auth_emulator
echo ""

echo -e "${CYAN}Starting services:${NC}"
echo "  • PostgreSQL (localhost:5432)"
echo "  • Backend (http://localhost:3000)"
echo "  • Frontend (http://localhost:4000)"
echo "  • Pub/Sub Emulator (localhost:$PUBSUB_PORT)"
echo "  • Firebase Auth Emulator (localhost:$FIREBASE_AUTH_PORT)"
if [ "$SKIP_STRIPE" = false ]; then
    echo "  • Stripe Webhook Listener"
fi
echo ""

# Add bun to PATH
export PATH="$HOME/.bun/bin:$PATH"

# Set emulator environment variables
export PUBSUB_EMULATOR_HOST="localhost:$PUBSUB_PORT"
export FIREBASE_AUTH_EMULATOR_HOST="localhost:$FIREBASE_AUTH_PORT"
export USE_FIREBASE_EMULATOR=true
export FIREBASE_PROJECT_ID=my-eb-app
export GOOGLE_CLOUD_PROJECT=my-eb-app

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