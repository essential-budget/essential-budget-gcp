#!/bin/bash

# Test Correlation ID Tracing
echo "Testing Correlation ID Tracing..."

# Enable tracing
export ENABLE_TRACING=true

# Test with a custom correlation ID
echo -e "\n1. Testing with custom correlation ID:"
curl -X GET http://localhost:9080/api/budgets \
  -H "Authorization: Bearer test-token-user1" \
  -H "X-Correlation-Id: test-correlation-123" \
  -H "Content-Type: application/json" \
  -v 2>&1 | grep -i "x-correlation-id"

echo -e "\n2. Testing without correlation ID (should generate one):"
curl -X GET http://localhost:9080/api/budgets \
  -H "Authorization: Bearer test-token-user1" \
  -H "Content-Type: application/json" \
  -v 2>&1 | grep -i "x-correlation-id"

echo -e "\n3. Testing POST with correlation ID:"
CORRELATION_ID="post-test-$(date +%s)"
echo "Using correlation ID: $CORRELATION_ID"

curl -X POST http://localhost:9080/api/budgets \
  -H "Authorization: Bearer test-token-user1" \
  -H "X-Correlation-Id: $CORRELATION_ID" \
  -H "Content-Type: application/json" \
  -d '{"nm": "Test Budget with Correlation", "curr": "USD"}' \
  -v 2>&1 | grep -i "x-correlation-id"

echo -e "\nCheck backend logs for correlation ID traces!"