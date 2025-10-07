# Backend Integration Tests

## Overview

This directory contains comprehensive integration tests for the EB App backend API. The tests run against a real server instance with a PostgreSQL database and Firebase Auth emulator, ensuring realistic end-to-end testing.

## Test Suites

### 1. **items-bulk-operations.test.ts**
Tests for item management and bulk operations:
- **Item Query Endpoints**: Get items by account/category
- **Bulk Operations**: Reorder items, update references
- **Item Event Operations**: Bulk updates, reordering, atomic resolution
- **AI/Transaction Endpoints**: Transaction matching, AI budget creation
- **Atomic Operations**: Cascade delete, budget restoration

### 2. **budgets-crud.test.ts**
Core budget functionality tests:
- Budget CRUD operations
- Account and category management
- Item operations with schedules
- Zod validation
- SQL injection protection

### 3. **auth-security.test.ts**
Authentication and security tests:
- Token validation
- User permissions and isolation
- Budget sharing scenarios
- Rate limiting
- Security boundaries

### 4. **complete-user-journey.test.ts**
End-to-end user journey testing:
- Full user flow from signup to budget management
- Multi-user scenarios
- Complex operations across entities
- Data integrity checks

## Running Tests

### Run ALL Integration Tests (Default)
```bash
npm run test:integration
# OR
bun test:integration
```
This runs **all** test files in the integration-tests directory, including:
- items-bulk-operations.test.ts
- budgets-crud.test.ts
- auth-security.test.ts
- complete-user-journey.test.ts

### Run Specific Test Suites
```bash
# Item and bulk operations tests
npm run test:integration:items

# Budget CRUD and core API tests
npm run test:integration:budgets

# Authentication and security tests
npm run test:integration:auth

# Complete user journey tests
npm run test:integration:journey

# Run any specific test file
./scripts/test-api-integration.sh <test-file-name>
```

## Test Infrastructure

The test script (`test-api-integration.sh`) automatically:
1. **Starts Firebase Auth Emulator** - No real authentication required
2. **Creates fresh test database** - `my_eb_app_test`
3. **Runs all migrations** - Sets up complete schema
4. **Starts test server** - On port 3456
5. **Runs specified tests** - Using Bun test runner
6. **Cleans up** - Stops all processes (database preserved for debugging)

## Test Coverage

### ✅ Well Tested
- Budget CRUD operations
- User authentication & isolation
- Account/Category management
- Item CRUD with schedules
- Zod validation
- All Phase 1 endpoints

### 🔄 Partially Tested
- SSE real-time updates
- History operations
- Change tracking

### ⏳ Not Yet Tested
- Subscription/Stripe webhooks
- Receipt OCR
- Grocery list generation
- Community prices

## Writing New Tests

### Test Structure
```typescript
describe('Feature Group', () => {
  beforeAll(async () => {
    // Setup test data
  });

  afterAll(async () => {
    // Cleanup
  });

  it('should do something', async () => {
    const response = await apiCall({
      method: 'POST',
      path: '/api/endpoint',
      token: testUser.token,
      body: { /* data */ },
      expectedStatus: 200,
    });

    expect(response.data).toHaveProperty('success', true);
  });
});
```

### Helper Functions
- `apiCall()` - Standardized API request with error handling
- `createTestUser()` - Creates user via Firebase emulator
- `setupTestData()` - Creates standard test entities

## Environment Variables

The test script automatically sets:
- `DATABASE_URL` - Points to test database
- `PORT` - Test server port (3456)
- `USE_FIREBASE_EMULATOR` - Enables emulator mode
- `FIREBASE_AUTH_EMULATOR_HOST` - Emulator connection

## Debugging

### View Test Database
```bash
psql -d my_eb_app_test
```

### Check Firebase Emulator UI
Open browser to: `http://localhost:4001`

### View Server Logs
The test server runs with hot reload, logs appear in terminal

### Common Issues

**Port Already in Use**
- The script automatically kills processes on required ports
- If issues persist: `lsof -ti :3456 | xargs kill -9`

**Database Connection Failed**
- Ensure Postgres.app is running
- Check database exists: `psql -lqt | grep my_eb_app_test`

**Firebase Emulator Won't Start**
- Check Firebase CLI installed: `firebase --version`
- Kill existing emulator: `lsof -ti :9099 | xargs kill -9`

## Best Practices

1. **Always use test tokens** - Never hardcode real credentials
2. **Clean up test data** - Use afterAll() hooks
3. **Test both success and failure** - Include error cases
4. **Use meaningful test names** - Describe what's being tested
5. **Group related tests** - Use describe() blocks
6. **Verify side effects** - Check database state after operations
7. **Test edge cases** - Empty arrays, null values, invalid IDs

## CI/CD Integration

These tests are designed to run in CI pipelines:
```yaml
- name: Run Integration Tests
  run: |
    npm run test:phase1
    npm run test:integration
```

Note: CI environment needs PostgreSQL and Firebase CLI installed.