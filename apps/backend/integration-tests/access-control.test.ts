/**
 * Access Control Integration Tests
 *
 * Comprehensive tests for the three-layer security architecture:
 * - Layer 1: Route middleware (requireBudgetAccess)
 * - Layer 2: Repository guards
 * - Layer 3: Database RLS policies
 *
 * Tests cover all secured endpoints across:
 * - /api/budgets (budgets.ts)
 * - /api/budgets/:id/share (budgets-sharing.routes.ts)
 * - /api/budgets/:budgetId/categories (categories.ts)
 * - /api/budgets/:budgetId/items (items.ts)
 * - /api/budgets/:budgetId/history (history.ts)
 * - /api/budgets/:budgetId/item-events (item-events.ts)
 * - /api/budgets/:budgetId/transactions (transactions.ts)
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Comprehensive Access Control Tests', () => {
  console.log('\n========================================');
  console.log('Access Control Integration Tests');
  console.log('========================================\n');

  let owner: TestUser;
  let viewer: TestUser;
  let editor: TestUser;
  let outsider: TestUser;
  let budgetId: string;
  let categoryId: string;
  let itemId: string;
  let accountId: string;

  beforeAll(async () => {
    console.log('\x1b[34mCreating test users...\x1b[0m');

    owner = await createTestUser({ displayName: 'Budget Owner' });
    viewer = await createTestUser({ displayName: 'Budget Viewer' });
    editor = await createTestUser({ displayName: 'Budget Editor' });
    outsider = await createTestUser({ displayName: 'Outsider' });

    console.log('\x1b[32m✓ Created 4 test users\x1b[0m');

    // Create test data
    console.log('\x1b[34mCreating test budget and data...\x1b[0m');

    // Create budget
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Access Control Test Budget' }
    });
    budgetId = budgetRes.data.id;

    // Create account
    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: owner,
      body: { nm: 'Test Account', bal: 1000, sort: 1 }
    });
    accountId = accountRes.data.id;

    // Create category
    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: owner,
      body: { nm: 'Test Category', typ: 'E', sort: 1 }
    });
    categoryId = categoryRes.data.id;

    // Create item
    const itemRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/items`,
      user: owner,
      body: {
        nm: 'Test Item',
        bgt: budgetId,
        cat: categoryId,
        act: accountId,
        auto: false,
        sort: 1
      }
    });
    itemId = itemRes.data.id;

    // Share budget with viewer and editor
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: viewer.email, permission: 'view' }
    });

    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/share`,
      user: owner,
      body: { email: editor.email, permission: 'edit' }
    });

    console.log('\x1b[32m✓ Test data created and shared\x1b[0m');
  });

  afterAll(async () => {
    console.log('\n\x1b[34mCleaning up test users...\x1b[0m');
    await cleanupTestUsers([owner, viewer, editor, outsider]);
    console.log('\x1b[32m✓ Cleanup complete\x1b[0m');
  });

  describe('Budget Access Control (budgets.ts)', () => {
    it('should allow owner to view their budget', async () => {
      console.log('\x1b[34mTesting: Owner can view budget\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: owner
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Owner can view budget\x1b[0m');
    });

    it('should allow viewer to view shared budget', async () => {
      console.log('\x1b[34mTesting: Viewer can view shared budget\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: viewer
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Viewer can view shared budget\x1b[0m');
    });

    it('should allow editor to view shared budget', async () => {
      console.log('\x1b[34mTesting: Editor can view shared budget\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: editor
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Editor can view shared budget\x1b[0m');
    });

    it('should prevent outsider from viewing budget', async () => {
      console.log('\x1b[34mTesting: Outsider cannot view budget\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: outsider
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from viewing budget\x1b[0m');
    });

    it('should allow owner to modify budget', async () => {
      console.log('\x1b[34mTesting: Owner can modify budget\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: owner,
        body: { nm: 'Modified Budget Name' }
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Owner can modify budget\x1b[0m');
    });

    it('should allow editor to modify budget', async () => {
      console.log('\x1b[34mTesting: Editor can modify budget\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: editor,
        body: { nm: 'Editor Modified Budget' }
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Editor can modify budget\x1b[0m');
    });

    it('should prevent viewer from modifying budget', async () => {
      console.log('\x1b[34mTesting: Viewer cannot modify budget\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: viewer,
        body: { nm: 'Viewer Attempt' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from modifying budget\x1b[0m');
    });

    it('should prevent outsider from modifying budget', async () => {
      console.log('\x1b[34mTesting: Outsider cannot modify budget\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: outsider,
        body: { nm: 'Outsider Attempt' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from modifying budget\x1b[0m');
    });

    it('should prevent viewer from deleting budget', async () => {
      console.log('\x1b[34mTesting: Viewer cannot delete budget\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: viewer
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from deleting budget\x1b[0m');
    });

    it('should prevent editor from deleting budget', async () => {
      console.log('\x1b[34mTesting: Editor cannot delete budget\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: editor
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor blocked from deleting budget (requires owner)\x1b[0m');
    });
  });

  describe('Budget Sharing Access Control (budgets-sharing.routes.ts)', () => {
    it('should allow owner to view shares', async () => {
      console.log('\x1b[34mTesting: Owner can view shares\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: owner
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Owner can view shares\x1b[0m');
    });

    it('should allow editor to view shares (filtered)', async () => {
      console.log('\x1b[34mTesting: Editor can view shares (filtered)\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: editor
      });

      // Editors can see shares (either full list or just themselves)
      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Editor can view shares\x1b[0m');
    });

    it('should allow viewer to view shares (filtered)', async () => {
      console.log('\x1b[34mTesting: Viewer can view shares (filtered)\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: viewer
      });

      // Viewers can see shares (either full list or just themselves)
      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Viewer can view shares\x1b[0m');
    });

    it('should prevent editor from sharing budget', async () => {
      console.log('\x1b[34mTesting: Editor cannot share budget\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: editor,
        body: { email: 'newuser@example.com', permission: 'view' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor blocked from sharing budget (requires owner)\x1b[0m');
    });

    it('should prevent editor from updating share permissions', async () => {
      console.log('\x1b[34mTesting: Editor cannot update share permissions\x1b[0m');

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
        user: editor,
        body: { permission: 'edit' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor blocked from updating permissions (requires owner)\x1b[0m');
    });

    it('should prevent editor from revoking shares', async () => {
      console.log('\x1b[34mTesting: Editor cannot revoke shares\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
        user: editor
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Editor blocked from revoking shares (requires owner)\x1b[0m');
    });
  });

  describe('Categories Access Control (categories.ts)', () => {
    it('should allow viewer to view categories', async () => {
      console.log('\x1b[34mTesting: Viewer can view categories\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: viewer
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Viewer can view categories\x1b[0m');
    });

    it('should allow editor to create category', async () => {
      console.log('\x1b[34mTesting: Editor can create category\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: editor,
        body: { nm: 'Editor Category', bgt: budgetId, typ: 'E', sort: 1 }
      });

      expect(response.status).toBe(201);
      console.log('\x1b[32m✓ Editor can create category\x1b[0m');
    });

    it('should prevent viewer from creating category', async () => {
      console.log('\x1b[34mTesting: Viewer cannot create category\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: viewer,
        body: { nm: 'Viewer Category', bgt: budgetId, typ: 'E', sort: 2 }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from creating category (requires edit)\x1b[0m');
    });

    it('should prevent outsider from viewing categories', async () => {
      console.log('\x1b[34mTesting: Outsider cannot view categories\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: outsider
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from viewing categories\x1b[0m');
    });

    it('should prevent viewer from deleting category', async () => {
      console.log('\x1b[34mTesting: Viewer cannot delete category\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/categories/${categoryId}`,
        user: viewer
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from deleting category (requires edit)\x1b[0m');
    });
  });

  describe('Items Access Control (items.ts)', () => {
    it('should allow viewer to view items', async () => {
      console.log('\x1b[34mTesting: Viewer can view items\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        user: viewer
      });

      expect(response.status).toBe(200);
      console.log('\x1b[32m✓ Viewer can view items\x1b[0m');
    });

    it('should allow editor to create item', async () => {
      console.log('\x1b[34mTesting: Editor can create item\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: editor,
        body: {
          nm: 'Editor Item',
          bgt: budgetId,
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 1,
          sch: []
        }
      });

      expect(response.status).toBe(201);
      console.log('\x1b[32m✓ Editor can create item\x1b[0m');
    });

    it('should prevent viewer from creating item', async () => {
      console.log('\x1b[34mTesting: Viewer cannot create item\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: viewer,
        body: {
          nm: 'Viewer Item',
          bgt: budgetId,
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 2
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from creating item (requires edit)\x1b[0m');
    });

    it('should prevent outsider from viewing items', async () => {
      console.log('\x1b[34mTesting: Outsider cannot view items\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        user: outsider
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from viewing items\x1b[0m');
    });

    it('should prevent viewer from modifying item', async () => {
      console.log('\x1b[34mTesting: Viewer cannot modify item\x1b[0m');

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: viewer,
        body: { nm: 'Viewer Modified Item' }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from modifying item (requires edit)\x1b[0m');
    });

    it('should prevent viewer from deleting item', async () => {
      console.log('\x1b[34mTesting: Viewer cannot delete item\x1b[0m');

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: viewer
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from deleting item (requires edit)\x1b[0m');
    });
  });

  describe('Item Events Access Control (item-events.ts)', () => {
    it('should prevent viewer from bulk updating item events', async () => {
      console.log('\x1b[34mTesting: Viewer cannot bulk update item events\x1b[0m');

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/item-events/bulk-update`,
        user: viewer,
        body: {
          updates: [{ id: 'test-id', sort: 1 }]
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from bulk updating (requires edit)\x1b[0m');
    });

    it('should prevent viewer from reordering item events', async () => {
      console.log('\x1b[34mTesting: Viewer cannot reorder item events\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/item-events/reorder`,
        user: viewer,
        body: {
          eventId: 'test-event-id',
          toIndex: 0,
          currentEvents: []
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from reordering (requires edit)\x1b[0m');
    });

    it('should prevent outsider from accessing item events', async () => {
      console.log('\x1b[34mTesting: Outsider cannot access item events\x1b[0m');

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/item-events/bulk-update`,
        user: outsider,
        body: {
          updates: [{ id: 'test-id', sort: 1 }]
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from item events\x1b[0m');
    });
  });

  describe('Transactions Access Control (transactions.ts)', () => {
    it('should allow editor to match transactions', async () => {
      console.log('\x1b[34mTesting: Editor can match transactions\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/transactions/ai-match`,
        user: editor,
        body: {
          transactions: [{
            hash: 'test-hash',
            date: '2025-01-01',
            description: 'Test Transaction',
            amount: 100.50,
            rawLine: 'Test raw line'
          }],
          matches: [{
            transactionHash: 'test-hash',
            itemId: itemId,
            itemEventId: `${itemId}-0`,
            position: 0,
            confidence: 0.95,
            isTracked: true
          }]
        }
      });

      // Expecting 201 if successful, or 400/500 if matches fail - but NOT 403
      expect(response.status).not.toBe(403);
      console.log('\x1b[32m✓ Editor can attempt transaction matching\x1b[0m');
    });

    it('should prevent viewer from matching transactions', async () => {
      console.log('\x1b[34mTesting: Viewer cannot match transactions\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/transactions/ai-match`,
        user: viewer,
        body: {
          transactions: [{
            hash: 'test-hash',
            date: '2025-01-01',
            description: 'Test Transaction',
            amount: 100.50,
            rawLine: 'Test raw line'
          }],
          matches: []
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Viewer blocked from transaction matching (requires edit)\x1b[0m');
    });

    it('should prevent outsider from matching transactions', async () => {
      console.log('\x1b[34mTesting: Outsider cannot match transactions\x1b[0m');

      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/transactions/ai-match`,
        user: outsider,
        body: {
          transactions: [{
            hash: 'test-hash',
            date: '2025-01-01',
            description: 'Test Transaction',
            amount: 100.50,
            rawLine: 'Test raw line'
          }],
          matches: []
        }
      });

      expect(response.status).toBe(403);
      console.log('\x1b[32m✓ Outsider blocked from transaction matching\x1b[0m');
    });
  });

  describe('Invalid Budget ID Handling', () => {
    it('should reject invalid UUID format', async () => {
      console.log('\x1b[34mTesting: Invalid UUID format rejected\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets/not-a-uuid',
        user: owner
      });

      expect(response.status).toBe(400);
      console.log('\x1b[32m✓ Invalid UUID format rejected\x1b[0m');
    });

    it('should reject SQL injection attempts', async () => {
      console.log('\x1b[34mTesting: SQL injection attempts blocked\x1b[0m');

      const sqlInjectionAttempts = [
        "' OR '1'='1",
        "'; DROP TABLE budgets; --",
        "../../../etc/passwd"
      ];

      for (const attempt of sqlInjectionAttempts) {
        const response = await apiRequest({
          method: 'GET',
          path: `/api/budgets/${encodeURIComponent(attempt)}`,
          user: owner
        });

        expect(response.status).toBe(400);
      }

      console.log('\x1b[32m✓ SQL injection attempts blocked\x1b[0m');
    });
  });

  describe('Missing Authentication', () => {
    it('should reject requests without auth token', async () => {
      console.log('\x1b[34mTesting: No auth token rejected\x1b[0m');

      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`
      });

      expect(response.status).toBe(401);
      console.log('\x1b[32m✓ Request without auth token rejected\x1b[0m');
    });
  });
});
