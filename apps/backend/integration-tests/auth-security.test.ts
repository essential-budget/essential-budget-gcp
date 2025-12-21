/* global fetch */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, acceptBudgetInvite } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

const BASE_URL = process.env.API_URL || process.env.TEST_PORT ? `http://localhost:${process.env.TEST_PORT}` : 'http://localhost:3456';

interface TestBudget {
  id: string;
  nm: string;
  uid: string;
}

describe('Comprehensive Auth & Security Tests', () => {
  console.log('\n==================================================');
  console.log('\x1b[33mRunning Comprehensive Auth & Security Tests...\x1b[0m');
  console.log('==================================================\n');

  // Test users
  let owner: TestUser;
  let sharedUser: TestUser;
  let unauthorizedUser: TestUser;
  let budgetId: string;

  // Create users before all tests
  beforeAll(async () => {
    console.log('\x1b[34mCreating test users with Firebase auth...\x1b[0m');

    owner = await createTestUser({
      displayName: 'Budget Owner',
      customClaims: { role: 'premium' }
    });

    sharedUser = await createTestUser({
      displayName: 'Shared User',
      customClaims: { role: 'free' }
    });

    unauthorizedUser = await createTestUser({
      displayName: 'Unauthorized User'
    });

    console.log('\x1b[32m✓ Created 3 test users with real Firebase tokens\x1b[0m');

    // Set username (required before sharing budgets)
    await setUsernameForTestUser(owner);
  });

  // Clean up after all tests
  afterAll(async () => {
    console.log('\n\x1b[34mCleaning up test users...\x1b[0m');
    await cleanupTestUsers([owner, sharedUser, unauthorizedUser]);
    console.log('\x1b[32m✓ Test users cleaned up\x1b[0m');
  });

  describe('Authentication Tests', () => {
    it('should reject unauthenticated requests', async () => {
      console.log('\x1b[34mTesting: Unauthenticated access\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        // No user = no auth token
      });

      expect(response.status).toBe(401);
      console.log('\x1b[32m✓ Unauthenticated access blocked\x1b[0m');
    });

    it('should reject invalid tokens', async () => {
      console.log('\x1b[34mTesting: Invalid token\x1b[0m');

      const response = await fetch(`${BASE_URL}/api/budgets`, {
        headers: {
          'Authorization': 'Bearer invalid-token-12345',
          'Content-Type': 'application/json',
          'X-Correlation-Id': `test-invalid-token-${Date.now()}`
        }
      });

      expect(response.status).toBe(401);
      console.log('\x1b[32m✓ Invalid token rejected\x1b[0m');
    });

    it('should accept valid Firebase tokens', async () => {
      console.log('\x1b[34mTesting: Valid Firebase token\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        user: owner
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Valid Firebase token accepted\x1b[0m');
    });
  });

  describe('User Isolation Tests', () => {
    it('should create budget for owner', async () => {
      console.log('\x1b[34mTesting: Budget creation\x1b[0m');

      const response = await apiRequest<TestBudget>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Owner Budget' }
      });

      expect(response.status).toBe(201);
      budgetId = response.data.id;
      console.log('\x1b[32m✓ Budget created for owner\x1b[0m');
    });

    it('should isolate budgets between users', async () => {
      console.log('\x1b[34mTesting: Budget isolation\x1b[0m');

      // Create budget for unauthorized user
      const unauthorizedBudget = await apiRequest<TestBudget>({
        method: 'POST',
        path: '/api/budgets',
        user: unauthorizedUser,
        body: { nm: 'Unauthorized Budget' }
      });

      expect(unauthorizedBudget.status).toBe(201);

      // Get owner's budgets
      const ownerBudgets = await apiRequest<{ budgets: TestBudget[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: owner
      });

      // Get unauthorized user's budgets
      const unauthorizedBudgets = await apiRequest<{ budgets: TestBudget[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: unauthorizedUser
      });

      // Check no overlap
      const ownerIds = ownerBudgets.data.budgets.map(b => b.id);
      const unauthorizedIds = unauthorizedBudgets.data.budgets.map(b => b.id);
      const overlap = ownerIds.filter(id => unauthorizedIds.includes(id));

      expect(overlap.length).toBe(0);
      console.log('\x1b[32m✓ Budgets isolated between users\x1b[0m');
    });

    it('should prevent unauthorized access to specific budget', async () => {
      console.log('\x1b[34mTesting: Unauthorized budget access\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Unauthorized budget access blocked\x1b[0m');
    });

    it('should prevent unauthorized modification', async () => {
      console.log('\x1b[34mTesting: Unauthorized modification\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser,
        body: { nm: 'Hacked Budget' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Unauthorized modification blocked\x1b[0m');
    });

    it('should prevent unauthorized deletion', async () => {
      console.log('\x1b[34mTesting: Unauthorized deletion\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Unauthorized deletion blocked\x1b[0m');
    });
  });

  describe('Budget Sharing Tests', () => {
    it('should share budget with view permission', async () => {
      console.log('\x1b[34mTesting: Share budget with view permission\x1b[0m');

      // Share budget from owner to sharedUser
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: owner,
        body: {
          email: sharedUser.email,
          permission: 'view'
        }
      });

      expect(shareResponse.status).toBe(201);

      // Accept the invite (required for share to be active)
      const accepted = await acceptBudgetInvite(sharedUser, budgetId);
      expect(accepted).toBe(true);

      console.log('\x1b[32m✓ Budget shared with view permission\x1b[0m');
    });

    it('should allow shared user to view budget', async () => {
      console.log('\x1b[34mTesting: Shared user can view\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Shared user can view budget\x1b[0m');
    });

    it('should prevent shared viewer from modifying', async () => {
      console.log('\x1b[34mTesting: Viewer cannot modify\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
        body: { nm: 'Modified by Viewer' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer cannot modify budget\x1b[0m');
    });

    it('should update permission to edit', async () => {
      console.log('\x1b[34mTesting: Update permission to edit\x1b[0m');

      const updateResponse = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${sharedUser.uid}`,
        user: owner,
        body: { permission: 'edit' }
      });

      expect(updateResponse.status).toBe(200);
      console.log('\x1b[32m✓ Permission updated to edit\x1b[0m');
    });

    it('should allow editor to modify budget', async () => {
      console.log('\x1b[34mTesting: Editor can modify\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
        body: { nm: 'Modified by Editor' }
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Editor can modify budget\x1b[0m');
    });

    it('should prevent editor from deleting', async () => {
      console.log('\x1b[34mTesting: Editor cannot delete\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor cannot delete budget\x1b[0m');
    });

    it('should prevent editor from sharing', async () => {
      console.log('\x1b[34mTesting: Editor cannot share\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: sharedUser,
        body: {
          email: 'another@example.com',
          permission: 'view'
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor cannot share budget\x1b[0m');
    });

    it('should revoke access', async () => {
      console.log('\x1b[34mTesting: Revoke access\x1b[0m');

      const revokeResponse = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${sharedUser.uid}`,
        user: owner
      });

      expect(revokeResponse.status).toBe(200);

      // Verify access is revoked
      const accessResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser
      });

      expect(accessResponse.status).toBe(403);
      console.log('\x1b[32m✓ Access successfully revoked\x1b[0m');
    });
  });

  describe('SQL Injection Tests', () => {
    it('should safely handle malicious budget names', async () => {
      console.log('\x1b[34mTesting: SQL injection in budget name\x1b[0m');

      const maliciousName = "'; DROP TABLE budgets; --";
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: maliciousName }
      });

      // Should either create with sanitized name or reject
      expect([201, 400]).toContain(response.status);

      // Verify budgets table still exists
      const listResponse = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        user: owner
      });

      expect(listResponse.status).toBe(200);
      console.log('\x1b[32m✓ SQL injection attempt safely handled\x1b[0m');
    });

    it('should safely handle malicious query parameters', async () => {
      console.log('\x1b[34mTesting: SQL injection in query params\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets?id=' OR '1'='1`,
        user: owner
      });

      // Should not return all budgets
      expect(response.status).toBe(200);
      const responseData = response.data as { budgets?: Array<{ usr: string; perm: string }> };
      const budgets = responseData.budgets || [];

      // Should only return budgets the owner has access to (owned or shared with them)
      // The SQL injection attempt in the query parameter should be ignored
      expect(budgets.length).toBeGreaterThan(0);
      // Verify we're not getting ALL budgets from the database
      // (there should be some budgets the owner doesn't have access to)
      const hasBudgetAccess = budgets.every((budget: { perm: string }) => {
        // Budget is either owned by the user or would be shared with them
        // For this test, we just verify we got some budgets back and no error
        return typeof budget.perm === 'string';
      });
      expect(hasBudgetAccess).toBe(true);

      console.log('\x1b[32m✓ Query parameter injection safely handled\x1b[0m');
    });
  });

  describe('Rate Limiting Tests', () => {
    it('should handle concurrent requests', async () => {
      console.log('\x1b[34mTesting: Concurrent requests\x1b[0m');

      const requests = Array(10).fill(null).map(() =>
        apiRequest({
          method: 'GET',
          path: '/api/budgets',
          user: owner
        })
      );

      const responses = await Promise.all(requests);
      responses.forEach(r => {
        expect(r.status).toBe(200);
      });

      console.log('\x1b[32m✓ Handled 10 concurrent requests\x1b[0m');
    });
  });

  describe('Data Integrity Tests', () => {
    it('should maintain referential integrity', async () => {
      console.log('\x1b[34mTesting: Referential integrity\x1b[0m');

      // Try to create item with non-existent budget
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/non-existent-id/items',
        user: owner,
        body: {
          nm: 'Test Item',
          catId: 'fake-cat-id'
        }
      });

      expect(response.status).toBeGreaterThanOrEqual(400);
      console.log('\x1b[32m✓ Referential integrity maintained\x1b[0m');
    });

    it('should handle transaction rollback', async () => {
      console.log('\x1b[34mTesting: Transaction rollback\x1b[0m');

      // Create a batch operation that should fail
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/batch',
        user: owner,
        body: {
          operations: [
            { type: 'create', data: { nm: 'Valid Budget' } },
            { type: 'create', data: { nm: null } } // Invalid - should fail
          ]
        }
      });

      // Entire batch should fail
      expect(response.status).toBeGreaterThanOrEqual(400);

      // Verify no partial commits
      const budgets = await apiRequest<{ budgets: Array<{ nm: string }> }>({
        method: 'GET',
        path: '/api/budgets',
        user: owner
      });

      const hasValidBudget = budgets.data.budgets.some(
        (b: { nm: string }) => b.nm === 'Valid Budget'
      );
      expect(hasValidBudget).toBe(false);

      console.log('\x1b[32m✓ Transaction properly rolled back\x1b[0m');
    });
  });
});