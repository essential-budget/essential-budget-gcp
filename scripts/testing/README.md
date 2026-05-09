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

### Single-instance: API Integration Tests
```bash
./scripts/testing/integration/test-api-integration.sh
```
Starts the Firebase Auth emulator, resets the test database, runs every migration in `apps/backend/migrations/` (which includes `059_extend_notifications_type_check.sql`), starts a single backend instance, and runs `bun test integration-tests/*.test.ts`. Use this for fast local iteration.

Pass an optional file name to run a single test:
```bash
./scripts/testing/integration/test-api-integration.sh plaid-budget-sync.test.ts
```

### Multi-instance: Distributed Integration Tests
```bash
./scripts/testing/integration/test-distributed-integration.sh
```
Starts 3 backend instances behind nginx with Redis as the SSE backplane and a Pub/Sub emulator, then runs the full `integration-tests/*.test.ts` suite. This is the closest local approximation to production and is what CI runs.

### Quick re-run against an already-running test server
```bash
./scripts/testing/integration/run-all-tests.sh           # every integration test
./scripts/testing/integration/run-all-tests.sh plaid     # only plaid-*.test.ts
./scripts/testing/integration/run-all-tests.sh budgets   # the budgets-crud suite
./scripts/testing/integration/run-all-tests.sh notifications  # notifications.test.ts plus plaid-notification-idempotency.test.ts
./scripts/testing/integration/run-all-tests.sh plaid-budget-sync.test.ts  # one specific file
```
Skips the start-up cost when iterating. Requires a backend on `${TEST_PORT:-3456}` (started by either of the two scripts above).

### Correlation ID Tests
```bash
./scripts/testing/integration/test-correlation-id.sh
./scripts/testing/integration/test-correlation-validation.sh
```
Verifies request correlation IDs for distributed tracing.

### Plaid integration coverage

The Plaid surface is split across four backend integration tests plus a
backend unit test plus six mobile unit tests. New writers should know which
file to extend when adding Plaid coverage:

| Layer | File | Covers |
|---|---|---|
| Backend integration | `apps/backend/integration-tests/plaid-budget-sync.test.ts` | Budget analysis with Plaid sources, link/unlink RLS, plaid_data_present one-way flag, subscription-cancel Plaid cleanup, the `requires_update` and `disabled` status gate at `POST /api/plaid/transactions`. |
| Backend integration | `apps/backend/integration-tests/plaid-notification-idempotency.test.ts` | Idempotency guards on the three Plaid notification creators; pins that the `notifications_type_check` constraint allows the Plaid notification types (depends on migration 059). |
| Backend integration | `apps/backend/integration-tests/plaid-webhook-signature.test.ts` | Webhook signature-verification 401 path under HTTP/1.1 and h2c. |
| Backend unit | `apps/backend/src/utils/__tests__/plaid-update-mode-recovery.test.ts` | Pins the exact set of Plaid item-error codes that route to the `422 NEEDS_FRESH_LINK` fallback in `/api/plaid/refresh-link-token`. |
| Mobile unit | `apps/mobile/src/features/plaid/hooks/usePlaidTransactions.test.ts` | Client-side parsing of the flat `409 ITEM_LOGIN_REQUIRED` payload, 429 rate limit, generic-error fallthrough. |
| Mobile unit | `apps/mobile/src/features/plaid/hooks/usePlaidReauth.test.ts` | The `422 NEEDS_FRESH_LINK` actionable warning toast, the danger toast on 5xx, the happy path. |
| Mobile unit | `apps/mobile/src/features/plaid/hooks/usePlaidEvents.test.ts` | SSE-driven warning toasts on `requires_update` and `disabled`. |
| Mobile unit | `apps/mobile/src/features/plaid/components/ConnectedBanksSettings.test.tsx` | Reconnect button visibility per item status. |
| Mobile unit | `apps/mobile/src/features/plaid/components/PlaidUnlinkConfirmDialog.test.tsx` | Match Transactions vocabulary in the unlink-confirm dialog. |
| Mobile unit | `apps/mobile/src/features/plaid/components/AccountPlaidSection.test.tsx` | Existing AccountPlaidSection coverage, including the "linking only at budget creation" rule. |

Background context for the Plaid coverage live in
`docs/production-incidents/2026-05-07-plaid-notifications-silently-dropped.md`
and `docs/production-incidents/2026-05-07-plaid-sync-gate-shadowed-by-env.md`.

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
# Run verification (lint + type-check + build, no tests)
./scripts/dev/verify.sh

# Run mobile unit tests (Vitest)
cd apps/mobile && bun run test

# Run backend integration tests (single-instance)
./scripts/testing/integration/test-api-integration.sh

# Or, if a test server is already running, re-run the suite without paying the startup cost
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
