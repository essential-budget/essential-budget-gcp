# Testing Scripts

Test scripts and utilities for Essential Budget application.

## Directory Structure

```
testing/
├── integration/              # Integration tests
├── performance/              # Performance & load tests
└── manual/                   # Manual testing utilities
```

## Integration Tests

### Run All Integration Tests
```bash
./scripts/testing/integration/run-all-tests.sh
```
Runs the complete integration test suite against local backend.

### API Integration Tests
```bash
./scripts/testing/integration/test-api-integration.sh
```
Tests API endpoints with authentication and authorization.

### Correlation ID Tests
```bash
./scripts/testing/integration/test-correlation-id.sh
./scripts/testing/integration/test-correlation-validation.sh
```
Verifies request correlation IDs for distributed tracing.

### Distributed Integration Tests
```bash
./scripts/testing/integration/test-distributed-integration.sh
```
Tests multi-instance backend scenarios with load balancing.

## Performance Tests

### Load Testing
```bash
./scripts/testing/performance/load-test.sh http://localhost:3000 50 30s
```
Runs load tests against the backend:
- First arg: Target URL
- Second arg: Number of concurrent users (default: 50)
- Third arg: Duration (default: 30s)

### Local Scaling Tests
```bash
./scripts/testing/performance/local-scaling.sh
```
Tests multiple backend instances locally with load balancing.

### Production Scaling Tests
```bash
./scripts/testing/performance/test-scaling.sh
```
Comprehensive scaling test with:
- Multiple backend instances (ports 9000-9002)
- Nginx load balancer (port 9080)
- Pub/Sub emulator for event distribution
- PostgreSQL shared database
- Automatic health checks and verification

## Manual Testing Utilities

### Generate Test Transactions
```bash
node scripts/testing/manual/generate-test-transactions.js
```
Generates realistic test transaction data for development.

### Test Paddle Checkout
```bash
npm run test:checkout
# or
node scripts/testing/manual/test-checkout.js
```
Tests Paddle checkout flow with test cards.

## Prerequisites

### Integration Tests
- Local PostgreSQL running
- Backend server running (or tests will start it)
- Valid `.env.local` configuration

### Performance Tests
- Docker Desktop running
- PostgreSQL running
- Google Cloud SDK (for Pub/Sub emulator)
- `curl`, `jq` installed

### Manual Tests
- Node.js installed
- Valid Paddle sandbox API keys
- Firebase Auth configured

## Environment Variables

Required secrets (stored in macOS Keychain):
- `DATABASE_URL` - PostgreSQL connection
- `FIREBASE_AUTH_EMULATOR_HOST` - Firebase auth emulator (if using)
- `TEST_EMAIL` and `TEST_PASSWORD` - For auth tests
- `PADDLE_API_KEY` - Paddle sandbox API key

## Common Workflows

### Pre-commit Testing
```bash
# Run verification (includes all checks)
./scripts/dev/verify.sh

# Run integration tests
./scripts/testing/integration/run-all-tests.sh
```

### Performance Validation
```bash
# Start local scaling environment
./scripts/testing/performance/test-scaling.sh

# In another terminal, run load test
./scripts/testing/performance/load-test.sh http://localhost:9080 100 60s
```

### Manual Feature Testing
```bash
# Generate test data
node scripts/testing/manual/generate-test-transactions.js

# Test premium checkout
node scripts/testing/manual/test-checkout.js
```

## Test Data Management

Integration tests automatically:
- Create isolated test databases
- Clean up after test completion
- Use transactions for test isolation

Performance tests:
- Use shared PostgreSQL database
- Create unique user IDs per test run
- Can be cleaned up with `./scripts/database/local/reset-local-db.sh`

## Troubleshooting

### Integration Tests Failing
```bash
# Check PostgreSQL is running
pg_isready -h localhost -p 5432

# Reset local database
./scripts/database/local/reset-local-db.sh

# Verify migrations applied
./scripts/database/local/migrate-local-db.sh
```

### Performance Tests Failing
```bash
# Check Docker is running
docker ps

# Check for port conflicts
lsof -i :9000,9001,9002,9080,8085

# View test logs
tail -f logs/backend-*.log
```
