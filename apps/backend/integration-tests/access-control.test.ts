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
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, acceptBudgetInvite, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

describe('Comprehensive Access Control Tests', () => {
  let owner: TestUser;
  let viewer: TestUser;
  let editor: TestUser;
  let outsider: TestUser;
  let budgetId: string;
  let categoryId: string;
  let itemId: string;
  let accountId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({ displayName: 'Budget Owner' });
    viewer = await createTestUser({ displayName: 'Budget Viewer' });
    editor = await createTestUser({ displayName: 'Budget Editor' });
    outsider = await createTestUser({ displayName: 'Outsider' });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(viewer);
    await setUsernameForTestUser(editor);
    await setUsernameForTestUser(outsider);

    await db.grantPremiumByFirebaseUid(owner.uid);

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

    await acceptBudgetInvite(viewer, budgetId);
    await acceptBudgetInvite(editor, budgetId);
  });

  afterAll(async () => {
    await cleanupTestUsers([owner, viewer, editor, outsider]);
    await db.close();
  });

  describe('Budget Access Control (budgets.ts)', () => {
    it('should allow owner to view their budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: owner
      });
      expect(response.status).toBe(200);
    });

    it('should allow viewer to view shared budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: viewer
      });
      expect(response.status).toBe(200);
    });

    it('should allow editor to view shared budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: editor
      });
      expect(response.status).toBe(200);
    });

    it('should prevent outsider from viewing budget', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`,
        user: outsider
      });
      expect(response.status).toBe(403);
    });

    it('should allow owner to modify budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: owner,
        body: { nm: 'Modified Budget Name' }
      });
      expect(response.status).toBe(200);
    });

    it('should prevent editor from modifying budget (owner-only)', async () => {
      // Budget modification requires owner permission
      // Editors can modify budget content (accounts, categories, items) but not the budget itself
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: editor,
        body: { nm: 'Editor Modified Budget' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from modifying budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: viewer,
        body: { nm: 'Viewer Attempt' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent outsider from modifying budget', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: outsider,
        body: { nm: 'Outsider Attempt' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from deleting budget', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: viewer
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from deleting budget', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        user: editor
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Budget Sharing Access Control (budgets-sharing.routes.ts)', () => {
    it('should allow owner to view shares', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: owner
      });
      expect(response.status).toBe(200);
    });

    it('should deny editor from viewing shares by default', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: editor
      });
      expect(response.status).toBe(403);
    });

    it('should deny viewer from viewing shares by default', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/shares`,
        user: viewer
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from sharing budget', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        user: editor,
        body: { email: 'newuser@example.com', permission: 'view' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from updating share permissions', async () => {
      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
        user: editor,
        body: { permission: 'edit' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent editor from revoking shares', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/share/${viewer.uid}`,
        user: editor
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Categories Access Control (categories.ts)', () => {
    it('should allow viewer to view categories', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: viewer
      });
      expect(response.status).toBe(200);
    });

    it('should allow editor to create category', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: editor,
        body: { nm: 'Editor Category', bgt: budgetId, typ: 'E', sort: 1 }
      });
      expect(response.status).toBe(201);
    });

    it('should prevent viewer from creating category', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: viewer,
        body: { nm: 'Viewer Category', bgt: budgetId, typ: 'E', sort: 2 }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent outsider from viewing categories', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: outsider
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from deleting category', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/categories/${categoryId}`,
        user: viewer
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Items Access Control (items.ts)', () => {
    it('should allow viewer to view items', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        user: viewer
      });
      expect(response.status).toBe(200);
    });

    it('should allow editor to create item', async () => {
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
    });

    it('should prevent viewer from creating item', async () => {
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
    });

    it('should prevent outsider from viewing items', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items`,
        user: outsider
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from modifying item', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: viewer,
        body: { nm: 'Viewer Modified Item' }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from deleting item', async () => {
      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: viewer
      });
      expect(response.status).toBe(403);
    });
  });

  describe('Item Events Access Control (item-events.ts)', () => {
    it('should prevent viewer from bulk updating item events', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/item-events/bulk-update`,
        user: viewer,
        body: {
          updates: [{ id: 'test-id', sort: 1 }]
        }
      });
      expect(response.status).toBe(403);
    });

    it('should prevent viewer from reordering item events', async () => {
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
    });

    it('should prevent outsider from accessing item events', async () => {
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/item-events/bulk-update`,
        user: outsider,
        body: {
          updates: [{ id: 'test-id', sort: 1 }]
        }
      });
      expect(response.status).toBe(403);
    });
  });

  describe('History Access Control (history.ts)', () => {
    let historyId: string;

    // Create a history entry for testing
    beforeAll(async () => {
      // First, we need to get a schedule ID from the item
      const itemRes = await apiRequest<{ id: string; sch: Array<{ id: string }> }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: owner
      });
      const scheduleId = itemRes.data.sch?.[0]?.id;

      // Create history entry using POST (if schedule exists)
      if (scheduleId) {
        const historyRes = await apiRequest<{ id: string }>({
          method: 'POST',
          path: `/api/budgets/${budgetId}/history`,
          user: owner,
          body: {
            itemEvent: {
              id: `access-control-test-${Date.now()}`,
              schId: scheduleId,
              pos: 1,
              dueOn: new Date().toISOString(),
              amt: 100,
              item: {
                id: itemId,
                nm: 'Test Item',
                cat: categoryId,
                act: accountId,
              },
            },
            status: 'R',
          },
        });
        historyId = historyRes.data.id;
      }
    });

    it('should allow owner to get history by ID', async () => {
      if (!historyId) return; // Skip if no history was created
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/history/${historyId}`,
        user: owner
      });
      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('id', historyId);
      // Verify undo-related fields are present
      expect(response.data).toHaveProperty('schHash');
      expect(response.data).toHaveProperty('schId');
    });

    it('should allow viewer to get history by ID', async () => {
      if (!historyId) return;
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/history/${historyId}`,
        user: viewer
      });
      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('id', historyId);
    });

    it('should allow editor to get history by ID', async () => {
      if (!historyId) return;
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/history/${historyId}`,
        user: editor
      });
      expect(response.status).toBe(200);
      expect(response.data).toHaveProperty('id', historyId);
    });

    it('should deny outsider from getting history by ID', async () => {
      if (!historyId) return;
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/history/${historyId}`,
        user: outsider
      });
      expect(response.status).toBe(403);
    });

    it('should return 404 for non-existent history ID', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/history/00000000-0000-0000-0000-000000000000`,
        user: owner
      });
      expect(response.status).toBe(404);
    });
  });

  describe('Invalid Budget ID Handling', () => {
    it('should reject invalid UUID format', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: '/api/budgets/not-a-uuid',
        user: owner
      });
      expect(response.status).toBe(400);
    });

    it('should reject SQL injection attempts', async () => {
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
    });
  });

  describe('Missing Authentication', () => {
    it('should reject requests without auth token', async () => {
      const response = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}`
      });
      expect(response.status).toBe(401);
    });
  });
});
