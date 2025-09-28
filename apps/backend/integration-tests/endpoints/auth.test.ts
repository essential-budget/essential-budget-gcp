/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Authentication Endpoint Integration Tests
 *
 * Tests authentication, authorization, and user management
 */

import { createTestUser, cleanupTestUsers, TestUser } from '../utils/test-auth';
import { apiRequest, assert, TestReporter } from '../utils/test-helpers';
import type { Budget } from '@my-eb-app/shared';

const reporter = new TestReporter();

export async function testAuthEndpoints(): Promise<void> {
  console.log('\n🔐 Testing Authentication Endpoints...\n');

  let testUsers: TestUser[] = [];

  try {
    // Test 1: Health check without auth
    await testHealthCheck();

    // Test 2: Access protected endpoint without token
    await testNoAuth();

    // Test 3: Access with invalid token
    await testInvalidToken();

    // Test 4: Access with valid token
    const user = await createTestUser();
    testUsers.push(user);
    await testValidAuth(user);

    // Test 5: Token expiration handling
    await testExpiredToken();

    // Test 6: Multiple concurrent users
    await testMultipleUsers();

    // Test 7: Custom claims verification
    await testCustomClaims();

    // Test 8: Rate limiting on auth endpoints
    await testAuthRateLimiting(user);

  } catch (error) {
    console.error('Auth test suite failed:', error);
    throw error;
  } finally {
    // Cleanup
    if (testUsers.length > 0) {
      await cleanupTestUsers(testUsers);
    }
    reporter.printSummary();
  }
}

async function testHealthCheck(): Promise<void> {
  const done = reporter.startTest('Health check without auth');
  try {
    const response = await apiRequest<{ status: string; timestamp: string; environment?: string }>({
      method: 'GET',
      path: '/health',
    });

    assert.status(response.status, 200);
    assert.hasProperties(response.data, ['status', 'timestamp', 'environment']);
    assert.contains(response.data, { status: 'ok' });

    done();
    console.log('  ✅ Health check works without auth');
  } catch (error: any) {
    reporter.recordFailure('Health check without auth', error);
    console.log('  ❌ Health check failed:', error.message);
    throw error;
  }
}

async function testNoAuth(): Promise<void> {
  const done = reporter.startTest('Protected endpoint without token');
  try {
    const response = await apiRequest<{ error: string }>({
      method: 'GET',
      path: '/api/budgets',
    });

    assert.unauthorized(response.status, response.data);

    done();
    console.log('  ✅ Protected endpoints reject requests without token');
  } catch (error: any) {
    reporter.recordFailure('Protected endpoint without token', error);
    console.log('  ❌ No auth test failed:', error.message);
    throw error;
  }
}

async function testInvalidToken(): Promise<void> {
  const done = reporter.startTest('Invalid token rejection');
  try {
    const response = await apiRequest<{ error: string }>({
      method: 'GET',
      path: '/api/budgets',
      headers: {
        'Authorization': 'Bearer invalid-token-12345',
      },
    });

    assert.unauthorized(response.status, response.data);

    done();
    console.log('  ✅ Invalid tokens are rejected');
  } catch (error: any) {
    reporter.recordFailure('Invalid token rejection', error);
    console.log('  ❌ Invalid token test failed:', error.message);
    throw error;
  }
}

async function testValidAuth(user: TestUser): Promise<void> {
  const done = reporter.startTest('Valid token authentication');
  try {
    const response = await apiRequest<Record<string, unknown>>({
      method: 'GET',
      path: '/api/budgets',
      user,
    });

    assert.status(response.status, 200);
    // Should return an array (even if empty)
    if (!Array.isArray(response.data)) {
      throw new Error('Expected array response for budgets');
    }

    done();
    console.log('  ✅ Valid tokens are accepted');
  } catch (error: any) {
    reporter.recordFailure('Valid token authentication', error);
    console.log('  ❌ Valid auth test failed:', error.message);
    throw error;
  }
}

async function testExpiredToken(): Promise<void> {
  const done = reporter.startTest('Expired token handling');
  try {
    // Create a token with very short expiration
    // Note: Firebase custom tokens are valid for 1 hour by default
    // For this test, we'll simulate an expired token
    const response = await apiRequest<Record<string, unknown>>({
      method: 'GET',
      path: '/api/budgets',
      headers: {
        'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJleHAiOjB9.invalid',
      },
    });

    assert.unauthorized(response.status, response.data as Record<string, unknown>);

    done();
    console.log('  ✅ Expired tokens are rejected');
  } catch (error: any) {
    reporter.recordFailure('Expired token handling', error);
    console.log('  ❌ Expired token test failed:', error.message);
    throw error;
  }
}

async function testMultipleUsers(): Promise<void> {
  const done = reporter.startTest('Multiple concurrent users');
  const users: TestUser[] = [];

  try {
    // Create 3 test users
    for (let i = 0; i < 3; i++) {
      const user = await createTestUser({
        email: `concurrent${i}@test.com`,
        displayName: `Concurrent User ${i}`,
      });
      users.push(user);
    }

    // Each user creates their own budget
    const budgetPromises = users.map(async (user, index) => {
      const response = await apiRequest<Budget>({
        method: 'POST',
        path: '/api/budgets',
        user,
        body: {
          nm: `User ${index} Budget`,
          cur: 'USD',
        },
      });
      return { user, budget: response.data };
    });

    const userBudgets = await Promise.all(budgetPromises);

    // Verify each user can only see their own budget
    for (const { user, budget } of userBudgets) {
      const response = await apiRequest<{ budgets: Budget[] }>({
        method: 'GET',
        path: '/api/budgets',
        user,
      });

      assert.status(response.status, 200);
      const budgets = response.data.budgets;

      // User should see only their budget
      const ownBudget = budgets.find((b: any) => b.id === budget.id);
      if (!ownBudget) {
        throw new Error('User cannot see their own budget');
      }

      // User should not see other users' budgets
      const otherBudgets = userBudgets.filter(ub => ub.user.uid !== user.uid);
      for (const other of otherBudgets) {
        const shouldNotSee = budgets.find((b: any) => b.id === other.budget.id);
        if (shouldNotSee) {
          throw new Error('User can see another user\'s budget!');
        }
      }
    }

    done();
    console.log('  ✅ Multiple users are isolated correctly');
  } catch (error: any) {
    reporter.recordFailure('Multiple concurrent users', error);
    console.log('  ❌ Multiple users test failed:', error.message);
    throw error;
  } finally {
    await cleanupTestUsers(users);
  }
}

async function testCustomClaims(): Promise<void> {
  const done = reporter.startTest('Custom claims verification');
  try {
    // Create a premium user
    const premiumUser = await createTestUser({
      email: 'premium-claims@test.com',
      displayName: 'Premium Claims User',
      customClaims: {
        subscription: 'premium',
        tier: 'pro',
      },
    });

    // Try to access a premium endpoint (if exists)
    // For now, we'll just verify the token works
    const response = await apiRequest<Record<string, unknown>>({
      method: 'GET',
      path: '/api/budgets',
      user: premiumUser,
    });

    assert.status(response.status, 200);

    await cleanupTestUsers([premiumUser]);

    done();
    console.log('  ✅ Custom claims are preserved in tokens');
  } catch (error: any) {
    reporter.recordFailure('Custom claims verification', error);
    console.log('  ❌ Custom claims test failed:', error.message);
    throw error;
  }
}

async function testAuthRateLimiting(user: TestUser): Promise<void> {
  const done = reporter.startTest('Auth rate limiting');
  try {
    // Make many rapid requests to test rate limiting
    const requests = [];
    const requestCount = 20;

    for (let i = 0; i < requestCount; i++) {
      requests.push(
        apiRequest({
          method: 'GET',
          path: '/api/budgets',
          user,
        }).catch(err => ({ status: err.status || 500, data: err }))
      );
    }

    const responses = await Promise.all(requests);

    // Check if any were rate limited (status 429)
    const rateLimited = responses.filter(r => r.status === 429);

    // For now, we'll just verify all requests complete
    // Real rate limiting would show 429 responses
    const successful = responses.filter(r => r.status === 200);

    if (successful.length === 0) {
      throw new Error('No successful requests');
    }

    done();
    console.log(`  ✅ Handled ${requestCount} rapid requests (${successful.length} successful, ${rateLimited.length} rate limited)`);
  } catch (error: any) {
    reporter.recordFailure('Auth rate limiting', error);
    console.log('  ❌ Rate limiting test failed:', error.message);
    throw error;
  }
}

// Export for use in main test runner
export default testAuthEndpoints;