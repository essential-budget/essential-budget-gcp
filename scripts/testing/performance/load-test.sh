#!/bin/bash

# Load testing script using various tools

echo "🔥 Load Testing Script"
echo "====================="

# Configuration
TARGET_URL="${1:-http://localhost:8080}"
CONCURRENT_USERS="${2:-50}"
DURATION="${3:-30s}"
REQUESTS_PER_SECOND="${4:-100}"

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Function to test with Apache Bench (ab)
test_with_ab() {
    echo -e "${BLUE}Testing with Apache Bench...${NC}"
    ab -n 1000 -c $CONCURRENT_USERS -g ab-results.tsv "$TARGET_URL/health"
}

# Function to test with hey (better than ab)
test_with_hey() {
    echo -e "${BLUE}Testing with hey...${NC}"

    # Install hey if not present
    if ! command -v hey &> /dev/null; then
        echo "Installing hey..."
        go install github.com/rakyll/hey@latest
    fi

    hey -z $DURATION -c $CONCURRENT_USERS -q $REQUESTS_PER_SECOND \
        -H "Content-Type: application/json" \
        -m GET \
        "$TARGET_URL/api/budgets"
}

# Function to test with vegeta (advanced load testing)
test_with_vegeta() {
    echo -e "${BLUE}Testing with vegeta...${NC}"

    # Install vegeta if not present
    if ! command -v vegeta &> /dev/null; then
        echo "Installing vegeta..."
        go install github.com/tsenart/vegeta@latest
    fi

    # Create targets file
    cat > vegeta-targets.txt << EOF
GET $TARGET_URL/health
GET $TARGET_URL/api/budgets
Authorization: Bearer test-token

POST $TARGET_URL/api/budgets
Content-Type: application/json
Authorization: Bearer test-token
@vegeta-body.json
EOF

    # Create sample body
    echo '{"nm":"Load Test Budget","cur":"USD"}' > vegeta-body.json

    # Run attack
    vegeta attack -duration=$DURATION -rate=$REQUESTS_PER_SECOND -targets=vegeta-targets.txt | \
        vegeta report -type=text

    # Generate HTML report
    vegeta attack -duration=$DURATION -rate=$REQUESTS_PER_SECOND -targets=vegeta-targets.txt | \
        vegeta plot > vegeta-report.html

    echo -e "${GREEN}HTML report saved to vegeta-report.html${NC}"
}

# Function to test SSE connections
test_sse_connections() {
    echo -e "${BLUE}Testing SSE connections...${NC}"

    # Create a script to open multiple SSE connections
    cat > test-sse.js << 'EOF'
const EventSource = require('eventsource');

const numConnections = process.argv[2] || 10;
const url = process.argv[3] || 'http://localhost:8080/api/sse/stream';

const connections = [];

for (let i = 0; i < numConnections; i++) {
    const es = new EventSource(url, {
        headers: {
            'Authorization': 'Bearer test-token-' + i
        }
    });

    es.onopen = () => {
        console.log(`Connection ${i} opened`);
    };

    es.onmessage = (event) => {
        console.log(`Connection ${i} received:`, event.data);
    };

    es.onerror = (error) => {
        console.error(`Connection ${i} error:`, error);
    };

    connections.push(es);
}

// Keep connections open for 30 seconds
setTimeout(() => {
    connections.forEach(es => es.close());
    console.log('All connections closed');
    process.exit(0);
}, 30000);
EOF

    node test-sse.js $CONCURRENT_USERS "$TARGET_URL/api/sse/stream"
}

# Function to monitor backend health during load
monitor_backends() {
    echo -e "${BLUE}Monitoring backend health...${NC}"

    while true; do
        clear
        echo "Backend Health Status - $(date)"
        echo "================================"

        for port in 3000 3001 3002; do
            if curl -s http://localhost:$port/health > /dev/null 2>&1; then
                RESPONSE_TIME=$(curl -o /dev/null -s -w '%{time_total}' http://localhost:$port/health)
                echo -e "${GREEN}✓ Port $port: UP (${RESPONSE_TIME}s)${NC}"
            else
                echo -e "${RED}✗ Port $port: DOWN${NC}"
            fi
        done

        # Check nginx stats
        echo ""
        echo "Nginx Status:"
        curl -s http://localhost:8080/nginx-status 2>/dev/null || echo "Status not available"

        sleep 2
    done
}

# Function for distributed tracing simulation
test_with_tracing() {
    echo -e "${BLUE}Testing with distributed tracing...${NC}"

    # Send requests with correlation IDs
    for i in {1..100}; do
        CORRELATION_ID="test-$(uuidgen)"

        curl -H "X-Correlation-Id: $CORRELATION_ID" \
             -H "X-Request-Id: req-$i" \
             "$TARGET_URL/api/budgets" &

        if [ $((i % 10)) -eq 0 ]; then
            sleep 0.1
        fi
    done

    wait
    echo -e "${GREEN}Tracing test completed${NC}"
}

# Menu
echo ""
echo "Select test type:"
echo "1. Apache Bench (ab)"
echo "2. hey - HTTP load generator"
echo "3. vegeta - Advanced load testing"
echo "4. SSE connection test"
echo "5. Monitor backend health"
echo "6. Distributed tracing test"
echo "7. Run all tests"

read -p "Choice (1-7): " choice

case $choice in
    1) test_with_ab ;;
    2) test_with_hey ;;
    3) test_with_vegeta ;;
    4) test_sse_connections ;;
    5) monitor_backends ;;
    6) test_with_tracing ;;
    7)
        test_with_ab
        echo ""
        test_with_hey
        echo ""
        test_with_vegeta
        echo ""
        test_sse_connections
        ;;
    *)
        echo "Invalid choice"
        exit 1
        ;;
esac