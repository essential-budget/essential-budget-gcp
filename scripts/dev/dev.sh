#!/bin/bash

# Development Script
# Starts backend, frontend, and supporting services for local development
#
# Usage:
#   ./scripts/dev.sh              - Single backend instance (default)
#   ./scripts/dev.sh --multi      - Multiple backend instances + load balancer (tests Redis backplane)
#   ./scripts/dev.sh --webhooks   - Start ngrok tunnel for Paddle webhook testing
#   ./scripts/dev.sh --multi --webhooks - Both multi-instance and webhook tunnel

set -e  # Exit on any error

# Parse command line arguments
MULTI_INSTANCE=false
ENABLE_WEBHOOKS=false
for arg in "$@"; do
    case $arg in
        --multi|--multi-instance)
            MULTI_INSTANCE=true
            shift
            ;;
        --webhooks)
            ENABLE_WEBHOOKS=true
            shift
            ;;
    esac
done

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m' # No Color

# Configuration
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
REPO_ROOT="$( cd "$SCRIPT_DIR/../.." && pwd )"
REDIS_PORT=6379
NGINX_PORT=8080
BACKEND_PORT_1=3000
BACKEND_PORT_2=3001
BACKEND_PORT_3=3002

if [ "$MULTI_INSTANCE" = true ]; then
    echo -e "${GREEN}========================================${NC}"
    echo -e "${GREEN}  Multi-Instance Development Mode${NC}"
    echo -e "${GREEN}  (Testing Redis Backplane)${NC}"
    echo -e "${GREEN}========================================${NC}"
else
    echo -e "${GREEN}========================================${NC}"
    echo -e "${GREEN}  Starting Development Environment${NC}"
    echo -e "${GREEN}========================================${NC}"
fi
echo ""

# Function to check and kill process on port
check_and_kill_port() {
    local PORT=$1
    local SERVICE=$2

    # Check if port is in use (with retry on EAGAIN)
    local PIDS
    PIDS=$(lsof -Pi :$PORT -sTCP:LISTEN -t 2>/dev/null) || {
        # If lsof fails, wait and retry once
        sleep 0.5
        PIDS=$(lsof -Pi :$PORT -sTCP:LISTEN -t 2>/dev/null) || true
    }

    if [ -n "$PIDS" ]; then
        echo -e "${YELLOW}⚠️  Port $PORT is in use. Stopping existing $SERVICE...${NC}"
        echo "$PIDS" | xargs kill -9 2>/dev/null || true
        sleep 0.5
        echo -e "${GREEN}✓ Port $PORT cleared${NC}"
    fi
}

# Check if Docker is installed
if ! command -v docker &> /dev/null; then
    echo -e "${RED}✗ Docker is not installed${NC}"
    echo "Install Docker Desktop from https://www.docker.com/products/docker-desktop"
    exit 1
fi

# Check and clear all ports before starting
echo -e "${CYAN}Checking and clearing ports...${NC}"

# Stop Docker containers first (to avoid killing Docker daemon)
echo -e "${CYAN}Stopping Docker containers...${NC}"
docker compose -f "$REPO_ROOT/docker-compose.local.yml" down --remove-orphans 2>/dev/null || docker-compose -f "$REPO_ROOT/docker-compose.local.yml" down --remove-orphans 2>/dev/null || true
docker compose -f "$REPO_ROOT/docker-compose.local.yml" --profile multi-instance down --remove-orphans 2>/dev/null || docker-compose -f "$REPO_ROOT/docker-compose.local.yml" --profile multi-instance down --remove-orphans 2>/dev/null || true

# Remove any stale containers with our names (from other project directories)
docker rm -f my-eb-app-redis my-eb-app-nginx 2>/dev/null || true

# Kill any leftover processes from previous runs
pkill -f "stripe listen" 2>/dev/null || true

check_and_kill_port $BACKEND_PORT_1 "backend-1"
sleep 0.2  # Rate-limit lsof calls to avoid EAGAIN
if [ "$MULTI_INSTANCE" = true ]; then
    check_and_kill_port $BACKEND_PORT_2 "backend-2"
    sleep 0.2
    check_and_kill_port $BACKEND_PORT_3 "backend-3"
    sleep 0.2
fi
check_and_kill_port 4000 "frontend"
sleep 0.2
check_and_kill_port 4242 "Stripe CLI"
# Note: Don't kill Redis or nginx ports - they're handled by docker-compose -f "$REPO_ROOT/docker-compose.local.yml" down above
echo ""

# Check if Stripe CLI is installed
# DISABLED: Stripe functionality temporarily disabled
# if ! command -v stripe &> /dev/null; then
#     echo -e "${YELLOW}⚠️  Stripe CLI is not installed${NC}"
#     echo "Install with: brew install stripe/stripe-cli/stripe"
#     echo "Continuing without Stripe webhook listener..."
#     echo ""
#     SKIP_STRIPE=true
# else
#     SKIP_STRIPE=false
# fi
SKIP_STRIPE=true

# Check if ngrok is installed (for webhook testing)
SKIP_NGROK=true
if [ "$ENABLE_WEBHOOKS" = true ]; then
    if ! command -v ngrok &> /dev/null; then
        echo -e "${YELLOW}⚠️  ngrok is not installed${NC}"
        echo "Install with: brew install ngrok"
        echo "Continuing without webhook tunnel..."
        echo ""
    else
        SKIP_NGROK=false
    fi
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

    # Store child PIDs before they disappear
    CHILD_PIDS=$(jobs -p 2>/dev/null || true)

    # Kill all child processes gracefully (SIGTERM)
    if [ -n "$CHILD_PIDS" ]; then
        echo "$CHILD_PIDS" | xargs kill 2>/dev/null || true
    fi

    # Small delay to let concurrently propagate signals
    sleep 0.5

    # Give processes time to shut down gracefully before docker operations
    sleep 1

    # Stop Docker services (this can be slow, do it after giving processes time)
    echo -e "${YELLOW}Stopping Docker services...${NC}"
    docker-compose -f "$REPO_ROOT/docker-compose.local.yml" down --remove-orphans 2>/dev/null || true
    docker-compose -f "$REPO_ROOT/docker-compose.local.yml" --profile multi-instance down --remove-orphans 2>/dev/null || true

    # Give remaining processes time to shut down gracefully
    sleep 1

    # Force kill any processes that didn't stop (SIGKILL)
    if [ -n "$CHILD_PIDS" ]; then
        echo "$CHILD_PIDS" | xargs kill -9 2>/dev/null || true
    fi

    # Small delay before port verification to avoid EAGAIN on lsof
    sleep 0.5

    # Verify all ports are cleared (with retry on EAGAIN)
    PORTS_TO_CHECK="4000 4242 $REDIS_PORT $BACKEND_PORT_1 $BACKEND_PORT_2 $BACKEND_PORT_3 $NGINX_PORT"
    for port in $PORTS_TO_CHECK; do
        # Use timeout and retry to handle EAGAIN gracefully
        local attempt=0
        while [ $attempt -lt 2 ]; do
            if lsof -Pi :$port -sTCP:LISTEN -t >/dev/null 2>&1; then
                echo -e "${YELLOW}⚠️  Port $port still in use, force clearing...${NC}"
                lsof -Pi :$port -sTCP:LISTEN -t 2>/dev/null | xargs kill -9 2>/dev/null || true
                sleep 0.3
                break
            elif [ $? -eq 1 ]; then
                # Port is clear
                break
            else
                # Error (possibly EAGAIN), retry once
                attempt=$((attempt + 1))
                if [ $attempt -lt 2 ]; then
                    sleep 0.5
                fi
            fi
        done
    done

    echo -e "${GREEN}Development environment stopped.${NC}"
    exit 0
}

# Function to check and start PostgreSQL
start_postgres() {
    echo -e "${CYAN}Checking PostgreSQL...${NC}"

    # Check if postgres is running (handle EAGAIN errors gracefully)
    if pgrep -x "postgres" > /dev/null 2>&1; then
        echo -e "${GREEN}✓ PostgreSQL already running${NC}"
        return
    elif [ $? -eq 35 ]; then
        # EAGAIN error - system resources temporarily unavailable
        echo -e "${YELLOW}⚠️  System busy, retrying PostgreSQL check...${NC}"
        sleep 2
        if pgrep -x "postgres" > /dev/null 2>&1; then
            echo -e "${GREEN}✓ PostgreSQL already running${NC}"
            return
        fi
    fi

    echo -e "${YELLOW}⚠️  PostgreSQL not running, starting via Homebrew...${NC}"

    # Start PostgreSQL via Homebrew
    if ! brew services start postgresql@17 2>/dev/null; then
        echo -e "${RED}✗ Failed to start PostgreSQL${NC}"
        echo -e "${RED}   Please install PostgreSQL via: brew install postgresql@17${NC}"
        exit 1
    fi

    # Wait for postgres to start (check for process)
    for i in {1..15}; do
        # Use lsof as fallback if pgrep fails
        if pgrep -x "postgres" > /dev/null 2>&1 || lsof -Pi :5432 -sTCP:LISTEN -t >/dev/null 2>&1; then
            echo -e "${GREEN}✓ PostgreSQL started${NC}"
            # Give it one more second to fully initialize
            sleep 1
            return
        fi
        sleep 1
    done

    echo -e "${RED}✗ PostgreSQL failed to start${NC}"
    echo -e "${RED}   Please check PostgreSQL: brew services list${NC}"
    exit 1
}

# Function to start Redis via Docker Compose
start_redis() {
    echo -e "${CYAN}Starting Redis via Docker Compose...${NC}"

    # Check if Docker daemon is running
    if ! docker info >/dev/null 2>&1; then
        echo -e "${RED}✗ Docker is not running${NC}"
        echo -e "${RED}   Please start Docker Desktop and try again${NC}"
        exit 1
    fi

    # Check if already running (by container name from docker-compose.local.yml)
    if docker exec my-eb-app-redis redis-cli ping >/dev/null 2>&1; then
        echo -e "${GREEN}✓ Redis already running${NC}"
        return
    fi

    # Start Redis via Docker Compose (create container if needed)
    echo -e "${CYAN}  Creating/starting Redis container...${NC}"
    docker compose -f "$REPO_ROOT/docker-compose.local.yml" up -d redis 2>&1 || {
        # Fallback to legacy docker-compose command
        docker-compose -f "$REPO_ROOT/docker-compose.local.yml" up -d redis 2>&1 || {
            echo -e "${RED}✗ Failed to start Redis${NC}"
            echo -e "${RED}   Try running manually: docker compose -f docker-compose.local.yml up -d redis${NC}"
            exit 1
        }
    }

    # Wait for Redis to be healthy (check container directly)
    echo -e "${CYAN}  Waiting for Redis to be ready...${NC}"
    for i in {1..30}; do
        if docker exec my-eb-app-redis redis-cli ping >/dev/null 2>&1; then
            echo -e "${GREEN}✓ Redis started and healthy${NC}"
            return
        fi
        sleep 1
    done

    echo -e "${RED}✗ Redis failed to start within 30 seconds${NC}"
    echo -e "${RED}   Check Docker logs: docker compose -f docker-compose.local.yml logs redis${NC}"
    exit 1
}

# Function to start nginx load balancer
start_nginx() {
    echo -e "${CYAN}Starting nginx load balancer...${NC}"

    # Check if already running
    if docker exec my-eb-app-nginx nginx -t >/dev/null 2>&1; then
        echo -e "${GREEN}✓ Nginx already running${NC}"
        return
    fi

    # Generate nginx config from template
    echo -e "${CYAN}  Generating nginx config...${NC}"
    export BACKEND_HOST="host.docker.internal"
    export BACKEND_PORT_1="3000"
    export BACKEND_PORT_2="3001"
    export BACKEND_PORT_3="3002"
    export NGINX_LISTEN_PORT="8080"
    envsubst '${BACKEND_HOST} ${BACKEND_PORT_1} ${BACKEND_PORT_2} ${BACKEND_PORT_3} ${NGINX_LISTEN_PORT}' \
        < "$REPO_ROOT/nginx.local.conf" \
        > "$REPO_ROOT/nginx.generated.conf"

    # Start nginx via Docker Compose with multi-instance profile
    echo -e "${CYAN}  Creating/starting nginx container...${NC}"
    docker compose -f "$REPO_ROOT/docker-compose.local.yml" --profile multi-instance up -d nginx 2>&1 || {
        # Fallback to legacy docker-compose command
        docker-compose -f "$REPO_ROOT/docker-compose.local.yml" --profile multi-instance up -d nginx 2>&1 || {
            echo -e "${RED}✗ Failed to start nginx${NC}"
            echo -e "${RED}   Try running manually: docker compose -f docker-compose.local.yml --profile multi-instance up -d nginx${NC}"
            exit 1
        }
    }

    # Wait for nginx to start
    echo -e "${CYAN}  Waiting for nginx to be ready...${NC}"
    for i in {1..30}; do
        if curl -s http://localhost:$NGINX_PORT/nginx-health >/dev/null 2>&1; then
            echo -e "${GREEN}✓ Nginx started and healthy${NC}"
            return
        fi
        sleep 1
    done

    echo -e "${YELLOW}⚠️  Nginx may not have started properly${NC}"
    echo -e "${YELLOW}   Continuing anyway...${NC}"
}

# Trap exit signals to cleanup (INT for Ctrl+C, EXIT for any script termination)
trap cleanup INT EXIT

# Create SSL certs for HTTPS if they don't exist
CERTS_DIR="apps/mobile/certs"
if [ ! -f "$CERTS_DIR/localhost.key" ] || [ ! -f "$CERTS_DIR/localhost.crt" ]; then
    echo -e "${CYAN}Creating SSL certificates for HTTPS...${NC}"
    mkdir -p "$CERTS_DIR"
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
        -keyout "$CERTS_DIR/localhost.key" \
        -out "$CERTS_DIR/localhost.crt" \
        -subj "/CN=localhost" \
        -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" 2>/dev/null
    echo -e "${GREEN}✓ SSL certificates created${NC}"
    echo ""
fi

# Start PostgreSQL first (backend needs this)
start_postgres
echo ""

# Start Redis
start_redis
echo ""

# Start nginx load balancer if multi-instance mode
if [ "$MULTI_INSTANCE" = true ]; then
    start_nginx
    echo ""
fi

echo -e "${CYAN}Starting services:${NC}"
echo "  • PostgreSQL (localhost:5432)"
echo "  • Redis (localhost:$REDIS_PORT)"
if [ "$MULTI_INSTANCE" = true ]; then
    echo "  • Backend Instance 1 (http://localhost:$BACKEND_PORT_1)"
    echo "  • Backend Instance 2 (http://localhost:$BACKEND_PORT_2)"
    echo "  • Backend Instance 3 (http://localhost:$BACKEND_PORT_3)"
    echo "  • Nginx Load Balancer (http://localhost:$NGINX_PORT)"
else
    echo "  • Backend (http://localhost:$BACKEND_PORT_1)"
fi
echo "  • Frontend (https://localhost:4000)"
if [ "$SKIP_NGROK" = false ]; then
    echo "  • ngrok Webhook Tunnel (for Paddle webhooks)"
fi
echo ""
echo -e "${GREEN}Open in browser: https://localhost:4000/${NC}"
if [ "$SKIP_NGROK" = false ]; then
    echo ""
    echo -e "${MAGENTA}📡 Webhook tunnel starting... URL will be displayed shortly.${NC}"
fi
echo ""

# Add bun to PATH
export PATH="$HOME/.bun/bin:$PATH"

# Firebase configuration - use real Firebase Auth (not emulator) so backend can look up users
# Both frontend and backend must talk to the same Firebase Auth instance
# To use emulator instead, set USE_FIREBASE_EMULATOR=true and FIREBASE_AUTH_EMULATOR_HOST
export USE_FIREBASE_EMULATOR=false
export FIREBASE_PROJECT_ID=your-firebase-app
export GOOGLE_CLOUD_PROJECT=your-firebase-app

# Set multi-instance mode for frontend (Vite will read this)
if [ "$MULTI_INSTANCE" = true ]; then
    export VITE_MULTI_INSTANCE=true
    export VITE_BACKEND_PROXY_TARGET=http://localhost:$NGINX_PORT
else
    export VITE_MULTI_INSTANCE=false
    export VITE_BACKEND_PROXY_TARGET=http://localhost:$BACKEND_PORT_1
fi

# Load secrets from macOS Keychain
echo -e "${CYAN}Loading secrets from Keychain...${NC}"

# Track if any secrets are missing
SECRETS_MISSING=false

# Define secrets to load
SECRETS_TO_LOAD=(
    "PADDLE_API_KEY"
    "PADDLE_WEBHOOK_SECRET"
    "GEMINI_API_KEY"
    "PLAID_CLIENT_ID"
    "PLAID_SECRET"
    "PLAID_ENCRYPTION_KEY"
    "RECEIPT_CONTRIBUTOR_KEY_SECRET"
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

# Start services based on mode
if [ "$MULTI_INSTANCE" = true ]; then
    # Multi-instance mode: Start 3 backend instances
    if [ "$SKIP_NGROK" = false ]; then
        $CONCURRENTLY \
            --kill-others \
            --names 'BACKEND-1,BACKEND-2,BACKEND-3,FRONTEND,NGROK' \
            --prefix-colors 'yellow,yellow,yellow,cyan,magenta' \
            "cd apps/backend && PORT=$BACKEND_PORT_1 bun run dev" \
            "cd apps/backend && PORT=$BACKEND_PORT_2 bun run dev" \
            "cd apps/backend && PORT=$BACKEND_PORT_3 bun run dev" \
            "cd apps/mobile && bun run dev" \
            "$SCRIPT_DIR/ngrok-wrapper.sh $NGINX_PORT"
    else
        $CONCURRENTLY \
            --kill-others \
            --names 'BACKEND-1,BACKEND-2,BACKEND-3,FRONTEND' \
            --prefix-colors 'yellow,yellow,yellow,cyan' \
            "cd apps/backend && PORT=$BACKEND_PORT_1 bun run dev" \
            "cd apps/backend && PORT=$BACKEND_PORT_2 bun run dev" \
            "cd apps/backend && PORT=$BACKEND_PORT_3 bun run dev" \
            "cd apps/mobile && bun run dev"
    fi
else
    # Single-instance mode: Original behavior
    if [ "$SKIP_NGROK" = false ]; then
        $CONCURRENTLY \
            --kill-others \
            --names 'BACKEND,FRONTEND,NGROK' \
            --prefix-colors 'yellow,cyan,magenta' \
            "cd apps/backend && bun run dev" \
            "cd apps/mobile && bun run dev" \
            "$SCRIPT_DIR/ngrok-wrapper.sh $BACKEND_PORT_1"
    else
        $CONCURRENTLY \
            --kill-others \
            --names 'BACKEND,FRONTEND' \
            --prefix-colors 'yellow,cyan' \
            "cd apps/backend && bun run dev" \
            "cd apps/mobile && bun run dev"
    fi
fi
