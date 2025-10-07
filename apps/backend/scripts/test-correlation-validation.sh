#!/bin/bash

# Allow port override via environment variable
PORT=${PORT:-3000}
URL="http://localhost:$PORT"

echo "Testing Correlation ID Validation Security"
echo "=========================================="
echo "Testing on $URL"

# Test valid correlation IDs (should return 200)
echo -e "\n✅ Testing VALID correlation IDs (should return 200):"

echo "1. Valid UUID format:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: 550e8400-e29b-41d4-a716-446655440000" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "2. Valid alphanumeric with hyphens:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: test-correlation-123_456" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "3. No correlation ID (should generate one):"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "Content-Type: application/json" \
  -o /dev/null

# Test malicious correlation IDs (should return 400)
echo -e "\n❌ Testing MALICIOUS correlation IDs (should return 400):"

echo "1. Script injection attempt:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: <script>alert('XSS')</script>" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "2. JavaScript protocol:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: javascript:alert(1)" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "3. Event handler injection:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: test-onclick=alert(1)" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "4. Template injection:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H 'X-Correlation-Id: ${process.exit()}' \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "5. SQL injection characters:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: test'; DROP TABLE users--" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "6. Path traversal:"
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: ../../../etc/passwd" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo "7. Too long ID (over 128 chars):"
LONG_ID=$(python3 -c "print('a' * 200)")
curl -s -w " [HTTP %{http_code}]" -X GET $URL/health \
  -H "X-Correlation-Id: $LONG_ID" \
  -H "Content-Type: application/json" \
  -o /dev/null

echo -e "\n📝 Summary:"
echo "✅ Valid IDs should return HTTP 200"
echo "❌ Malicious IDs should return HTTP 400 Bad Request"
echo "📌 Check backend logs for warning messages about rejected IDs"