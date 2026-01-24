#!/bin/bash

# Local scaling test script
# Starts multiple backend instances on different ports

echo "🚀 Starting local scaling test environment..."

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
BASE_PORT=3000
NUM_INSTANCES=3
NGINX_CONFIG="/tmp/nginx-test.conf"

# Stop any existing instances
echo -e "${YELLOW}Stopping existing instances...${NC}"
pkill -f "bun.*src/index.ts" 2>/dev/null
docker stop nginx-lb 2>/dev/null
docker rm nginx-lb 2>/dev/null

# Start PostgreSQL if not running
if ! pg_isready -h localhost -p 5432 > /dev/null 2>&1; then
    echo -e "${BLUE}Starting PostgreSQL...${NC}"
    brew services start postgresql@14
    sleep 2
fi

# Start Pub/Sub emulator if not running
if ! lsof -i:8085 > /dev/null 2>&1; then
    echo -e "${BLUE}Starting Pub/Sub emulator...${NC}"
    gcloud beta emulators pubsub start --host-port=localhost:8085 &
    sleep 3
fi

# Create simple nginx config for local ports
cat > $NGINX_CONFIG << EOF
events {
    worker_connections 1024;
}

http {
    upstream backend_servers {
EOF

# Add backend servers to nginx config
for i in $(seq 1 $NUM_INSTANCES); do
    PORT=$((BASE_PORT + i - 1))
    echo "        server host.docker.internal:$PORT;" >> $NGINX_CONFIG
done

cat >> $NGINX_CONFIG << 'EOF'

        # Keep-alive connection pool (critical for performance)
        keepalive 32;
    }

    server {
        listen 80;

        location / {
            proxy_pass http://backend_servers;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Instance-Port $upstream_addr;
        }

        location /api/sse/ {
            proxy_pass http://backend_servers;
            proxy_http_version 1.1;
            proxy_set_header Connection '';
            proxy_buffering off;
            proxy_read_timeout 3600s;
        }
    }
}
EOF

# Start backend instances
echo -e "${GREEN}Starting $NUM_INSTANCES backend instances...${NC}"

for i in $(seq 1 $NUM_INSTANCES); do
    PORT=$((BASE_PORT + i - 1))
    INSTANCE_NAME="backend-$i"

    echo -e "${BLUE}Starting $INSTANCE_NAME on port $PORT...${NC}"

    # Set environment variables for this instance
    export PORT=$PORT
    export INSTANCE_ID=$INSTANCE_NAME
    export PUBSUB_EMULATOR_HOST=localhost:8085
    export ALLOWED_ORIGINS="http://localhost:4000,http://localhost:8080"

    # Start the instance in background
    nohup bun run src/index.ts > logs/$INSTANCE_NAME.log 2>&1 &

    echo -e "${GREEN}✓ Started $INSTANCE_NAME (PID: $!)${NC}"

    # Store PID for cleanup
    echo $! > .pids/$INSTANCE_NAME.pid

    sleep 1
done

# Wait for instances to be ready
echo -e "${YELLOW}Waiting for instances to be ready...${NC}"
sleep 3

# Health check all instances
echo -e "${BLUE}Health checking instances...${NC}"
for i in $(seq 1 $NUM_INSTANCES); do
    PORT=$((BASE_PORT + i - 1))
    if curl -s http://localhost:$PORT/health > /dev/null; then
        echo -e "${GREEN}✓ Instance $i (port $PORT) is healthy${NC}"
    else
        echo -e "${RED}✗ Instance $i (port $PORT) is not responding${NC}"
    fi
done

# Start nginx load balancer
echo -e "${BLUE}Starting nginx load balancer on port 8080...${NC}"
docker run -d \
    --name nginx-lb \
    -p 8080:80 \
    -v $(pwd)/$NGINX_CONFIG:/etc/nginx/nginx.conf:ro \
    --add-host=host.docker.internal:host-gateway \
    nginx:alpine

sleep 2

# Test load balancer
echo -e "${YELLOW}Testing load balancer...${NC}"
for i in {1..6}; do
    RESPONSE=$(curl -s -H "X-Test-Request: $i" http://localhost:8080/health)
    echo -e "${GREEN}Request $i: $RESPONSE${NC}"
done

echo -e "${GREEN}✅ Local scaling environment is ready!${NC}"
echo ""
echo "Access points:"
echo "  - Load Balancer: http://localhost:8080"
echo "  - Direct Instance 1: http://localhost:3000"
echo "  - Direct Instance 2: http://localhost:3001"
echo "  - Direct Instance 3: http://localhost:3002"
echo "  - Pub/Sub Emulator: http://localhost:8085"
echo ""
echo "To stop all instances, run: ./scripts/stop-scaling.sh"