import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

const BASE_URL =
  process.env.API_URL ||
  (process.env.TEST_PORT
    ? `http://localhost:${process.env.TEST_PORT}`
    : 'http://localhost:3456');

interface TestBudget {
  id: string;
  nm: string;
  uid: string;
}

describe('Comprehensive Auth & Security Tests', () => {
  let owner: TestUser;
  let sharedUser: TestUser;
  let unauthorizedUser: TestUser;
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({
      displayName: 'Budget Owner',
      customClaims: { role: 'premium' },
    });

    sharedUser = await createTestUser({
      displayName: 'Shared User',
      customClaims: { role: 'free' },
    });

    unauthorizedUser = await createTestUser({
      displayName: 'Unauthorized User',
    });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(sharedUser);
    await setUsernameForTestUser(unauthorizedUser);
    await db.grantPremiumByFirebaseUid(owner.uid);
  });

  afterAll(async () => {
    await cleanupTestUsers([owner, sharedUser, unauthorizedUser]);
    await db.close();
  });

  describe('Authentication Tests', () => {
    it('should reject unauthenticated requests', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
      });
      expect(response.status).toBe(401);
    });

    it('should reject invalid tokens', async () => {
      const response = await fetch(`${BASE_URL}/api/budgets`, {
        headers: {
          Authorization: 'Bearer invalid-token-12345',
          'Content-Type': 'application/json',
          'X-Correlation-Id': `test-invalid-token-${Date.now()}`,
        },
      });
      expect(response.status).toBe(401);
    });

    it('should accept valid Firebase tokens', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        user: owner,
      });
      expect(response.status).toBe(200);
    });
  });

  describe('User Isolation Tests', () => {
    it('should create budget for owner', async () => {
      const response = await apiRequest<TestBudget>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Owner Budget' },
      });
      expect(response.status).toBe(201);
      budgetId = response.data.id;
    });

    it('should isolate budgets between users', async () => {
      const unauthorizedBudget = await apiRequest<TestBudget>({
        method: 'POST',
        path: '/api/budgets',
        user: unauthorizedUser,
        body: { nm: 'Unauthorized Budget' },
      });
      expect(unauthorizedBudget.status).toBe(201);

      const ownerBudgets = await apiRequest<{ budgets: TestBudget[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: owner,
      });

      const unauthorizedBudgets = await apiRequest<{ budgets: TestBudget[] }>({
        method: 'GET',
        path: '/api/budgets',
        user: unauthorizedUser,
      });

      const ownerIds = ownerBudgets.data.budgets.map((b) => b.id);
      const unauthorizedIds = unauthorizedBudgets.data.budgets.map((b) => b.id);
      const overlap = ownerIds.filter((id) => unauthorizedIds.includes(id));
      expect(overlap.length).toBe(0);
    });

    it('should prevent unauthorized access to specific budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser,
      });
      expect(response.status).toBe(403);
    });

    it('should prevent unauthorized modification', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser,
        body: { nm: 'Hacked Budget' },
      });
      expect(response.status).toBe(403);
    });

    it('should prevent unauthorized deletion', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: unauthorizedUser,
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Budget Sharing Tests', () => {
    it('should share budget with view permission', async () => {
      const shareResponse = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: owner,
        body: {
          email: sharedUser.email,
          permission: 'view',
        },
      });
      expect(shareResponse.status).toBe(201);

      const accepted = await acceptBudgetInvite(sharedUser, budgetId);
      expect(accepted).toBe(true);
    });

    it('should allow shared user to view budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
      });
      expect(response.status).toBe(200);
    });

    it('should prevent shared viewer from modifying', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
        body: { nm: 'Modified by Viewer' },
      });
      expect(response.status).toBe(403);
    });

    it('should update permission to edit', async () => {
      const updateResponse = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${sharedUser.uid}`,
        user: owner,
        body: { permission: 'edit' },
      });
      expect(updateResponse.status).toBe(200);
    });

    it('should prevent editor from modifying budget (owner-only)', async () => {
      // Budget modification requires owner permission
      // Editors can modify budget content (accounts, categories, items) but not the budget itself
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
        body: { nm: 'Modified by Editor' },
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from deleting', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from sharing', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: sharedUser,
        body: {
          email: 'another@example.com',
          permission: 'view',
        },
      });
      expect(response.status).toBe(403);
    });

    it('should revoke access', async () => {
      const revokeResponse = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${sharedUser.uid}`,
        user: owner,
      });
      expect(revokeResponse.status).toBe(200);

      const accessResponse = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: sharedUser,
      });
      expect(accessResponse.status).toBe(403);
    });
  });

  describe('SQL Injection Tests', () => {
    it('should safely handle malicious budget names', async () => {
      const maliciousName = "'; DROP TABLE budgets; --";
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: maliciousName },
      });

      expect([201, 400]).toContain(response.status);

      const listResponse = await apiRequest({
        method: 'GET',
        path: '/api/budgets',
        user: owner,
      });
      expect(listResponse.status).toBe(200);
    });

    it('should safely handle malicious query parameters', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets?id=' OR '1'='1`,
        user: owner,
      });

      expect(response.status).toBe(200);
      const responseData = response.data as {
        budgets?: Array<{ usr: string; perm: string }>;
      };
      const budgets = responseData.budgets || [];

      expect(budgets.length).toBeGreaterThan(0);
      const hasBudgetAccess = budgets.every((budget: { perm: string }) => {
        return typeof budget.perm === 'string';
      });
      expect(hasBudgetAccess).toBe(true);
    });
  });

  describe('Rate Limiting Tests', () => {
    it('should handle concurrent requests', async () => {
      const requests = Array(10)
        .fill(null)
        .map(() =>
          apiRequest({
            method: 'GET',
            path: '/api/budgets',
            user: owner,
          }),
        );

      const responses = await Promise.all(requests);
      responses.forEach((r) => {
        expect(r.status).toBe(200);
      });
    });
  });

  describe('Data Integrity Tests', () => {
    it('should maintain referential integrity', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/non-existent-id/items',
        user: owner,
        body: {
          nm: 'Test Item',
          catId: 'fake-cat-id',
        },
      });
      expect(response.status).toBeGreaterThanOrEqual(400);
    });

    it('should handle transaction rollback', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/budgets/batch',
        user: owner,
        body: {
          operations: [
            { type: 'create', data: { nm: 'Valid Budget' } },
            { type: 'create', data: { nm: null } },
          ],
        },
      });

      expect(response.status).toBeGreaterThanOrEqual(400);

      const budgets = await apiRequest<{ budgets: Array<{ nm: string }> }>({
        method: 'GET',
        path: '/api/budgets',
        user: owner,
      });

      const hasValidBudget = budgets.data.budgets.some(
        (b: { nm: string }) => b.nm === 'Valid Budget',
      );
      expect(hasValidBudget).toBe(false);
    });
  });
});
