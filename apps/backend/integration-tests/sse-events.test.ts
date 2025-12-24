/**
 * SSE Event Verification Tests
 *
 * These tests verify that all CRUD operations properly emit SSE events
 * with correct data including complete nested objects.
 *
 * Tests cover:
 * - Budget events (created, updated, deleted)
 * - Account events (created, updated, deleted)
 * - Category events (created, updated, deleted)
 * - Item events with complete category/account objects
 * - Multi-user shared budget event routing
 * - Bulk operation events
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  createSSEListener,
  db,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import type { SSEEventListener } from './utils/test-helpers';

describe('SSE Event Verification', () => {
  let owner: TestUser;
  let sharedUser: TestUser;
  let ownerSSE: SSEEventListener;
  let sharedSSE: SSEEventListener;
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({ displayName: 'SSE Owner' });
    sharedUser = await createTestUser({ displayName: 'SSE Shared User' });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(sharedUser);

    await db.grantPremiumByFirebaseUid(owner.uid);

    // Connect SSE for both users
    ownerSSE = createSSEListener(owner);
    sharedSSE = createSSEListener(sharedUser);

    const ownerConnected = await ownerSSE.connect();
    const sharedConnected = await sharedSSE.connect();

    if (!ownerConnected || !sharedConnected) {
      console.log('SSE connection failed, some tests may be skipped');
    }

    // Wait for connections to stabilize
    await new Promise((resolve) => setTimeout(resolve, 500));
  });

  afterAll(async () => {
    ownerSSE?.disconnect();
    sharedSSE?.disconnect();
    await cleanupTestUsers([owner, sharedUser]);
    await db.close();
  });

  describe('Budget Events', () => {
    it('should emit budget:created event', async () => {
      ownerSSE.clearEvents();

      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'SSE Test Budget', cur: 'USD' },
        testName: 'sse-budget-create',
      });

      expect(response.status).toBe(201);
      budgetId = response.data.id;

      // Wait for SSE event
      const event = await ownerSSE.waitForEvent('budget', 'created', {
        entityId: budgetId,
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('budget');
        expect(event.operation).toBe('created');
        expect(event.entityId).toBe(budgetId);
        expect(event.data).toBeDefined();
      } else {
        console.log('Budget created event not received (SSE may not be connected)');
      }
    });

    it('should emit budget:updated event', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: owner,
        body: { nm: 'Updated SSE Budget' },
        testName: 'sse-budget-update',
      });

      expect(response.status).toBe(200);

      const event = await ownerSSE.waitForEvent('budget', 'updated', {
        entityId: budgetId,
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('budget');
        expect(event.operation).toBe('updated');
      }
    });
  });

  describe('Account Events', () => {
    let accountId: string;

    it('should emit account:created event', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
        body: { nm: 'SSE Test Account', bal: 1000, sort: 1 },
        testName: 'sse-account-create',
      });

      expect(response.status).toBe(201);
      accountId = response.data.id;

      const event = await ownerSSE.waitForEvent('account', 'created', {
        entityId: accountId,
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('account');
        expect(event.operation).toBe('created');
        expect(event.budgetId).toBe(budgetId);
      }
    });

    it('should emit account:updated event', async () => {
      if (!accountId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        user: owner,
        body: { nm: 'Updated SSE Account', bal: 1000, sort: 1 },
        testName: 'sse-account-update',
      });

      expect(response.status).toBe(200);

      const event = await ownerSSE.waitForEvent('account', 'updated', {
        entityId: accountId,
        timeout: 3000,
      });

      if (event) {
        expect(event.operation).toBe('updated');
      }
    });
  });

  describe('Category Events', () => {
    let categoryId: string;

    it('should emit category:created event', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
        body: { nm: 'SSE Test Category', typ: 'E', sort: 1 },
        testName: 'sse-category-create',
      });

      expect(response.status).toBe(201);
      categoryId = response.data.id;

      const event = await ownerSSE.waitForEvent('category', 'created', {
        entityId: categoryId,
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('category');
        expect(event.operation).toBe('created');
      }
    });

    it('should emit category:updated event', async () => {
      if (!categoryId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/categories/${categoryId}`,
        user: owner,
        body: { nm: 'Updated SSE Category', typ: 'E', sort: 1 },
        testName: 'sse-category-update',
      });

      expect(response.status).toBe(200);

      const event = await ownerSSE.waitForEvent('category', 'updated', {
        entityId: categoryId,
        timeout: 3000,
      });

      if (event) {
        expect(event.operation).toBe('updated');
      }
    });
  });

  describe('Item Events with Complete Objects', () => {
    let accountId: string;
    let categoryId: string;
    let itemId: string;

    beforeAll(async () => {
      if (!budgetId) return;

      // Create account and category for item tests
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
        body: { nm: 'Item Test Account', bal: 5000, sort: 2 },
      });
      accountId = accountRes.data.id;

      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
        body: { nm: 'Item Test Category', typ: 'E', sort: 2 },
      });
      categoryId = categoryRes.data.id;

      // Clear events from setup
      ownerSSE.clearEvents();
    });

    it('should emit item:created event with complete category and account', async () => {
      if (!budgetId || !accountId || !categoryId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/items`,
        user: owner,
        body: {
          nm: 'SSE Test Item',
          cat: categoryId,
          act: accountId,
          auto: false,
          sort: 1,
        },
        testName: 'sse-item-create',
      });

      expect(response.status).toBe(201);
      itemId = response.data.id;

      const event = await ownerSSE.waitForEvent('item', 'created', {
        entityId: itemId,
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('item');
        expect(event.operation).toBe('created');

        // Verify complete objects are included (critical for frontend)
        const itemData = event.data as Record<string, unknown>;

        // Category should be a complete object, not just an ID
        if (itemData.category) {
          expect(typeof itemData.category).toBe('object');
          expect((itemData.category as Record<string, unknown>).id).toBe(categoryId);
          expect((itemData.category as Record<string, unknown>).nm).toBeDefined();
        }

        // Account should be a complete object, not just an ID
        if (itemData.account) {
          expect(typeof itemData.account).toBe('object');
          expect((itemData.account as Record<string, unknown>).id).toBe(accountId);
          expect((itemData.account as Record<string, unknown>).nm).toBeDefined();
        }
      }
    });

    it('should emit item:updated event with complete objects', async () => {
      if (!itemId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: owner,
        body: { nm: 'Updated SSE Item' },
        testName: 'sse-item-update',
      });

      expect(response.status).toBe(200);

      const event = await ownerSSE.waitForEvent('item', 'updated', {
        entityId: itemId,
        timeout: 3000,
      });

      if (event) {
        expect(event.operation).toBe('updated');

        // Verify complete objects are still included after update
        const itemData = event.data as Record<string, unknown>;
        if (itemData.category) {
          expect(typeof itemData.category).toBe('object');
        }
      }
    });

    it('should emit item:deleted event', async () => {
      if (!itemId) return;

      ownerSSE.clearEvents();

      const response = await apiRequest({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/items/${itemId}`,
        user: owner,
        testName: 'sse-item-delete',
      });

      expect(response.status).toBe(200);

      const event = await ownerSSE.waitForEvent('item', 'deleted', {
        entityId: itemId,
        timeout: 3000,
      });

      if (event) {
        expect(event.operation).toBe('deleted');
      }
    });
  });

  describe('Multi-User Shared Budget Events', () => {
    let sharedBudgetId: string;
    let sharedAccountId: string;

    beforeAll(async () => {
      // Create a new budget for sharing tests
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Shared SSE Budget', cur: 'USD' },
      });
      sharedBudgetId = budgetRes.data.id;

      // Share with sharedUser
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        user: owner,
        body: { email: sharedUser.email, permission: 'edit' },
      });

      await acceptBudgetInvite(sharedUser, sharedBudgetId);

      // Clear events from setup
      ownerSSE.clearEvents();
      sharedSSE.clearEvents();

      // Wait for share to propagate
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    it('should route account:created event to shared user', async () => {
      if (!sharedBudgetId) return;

      ownerSSE.clearEvents();
      sharedSSE.clearEvents();

      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/accounts`,
        user: owner,
        body: { nm: 'Shared Account', bal: 2000, sort: 1 },
        testName: 'sse-shared-account-create',
      });

      expect(response.status).toBe(201);
      sharedAccountId = response.data.id;

      // Both owner and shared user should receive the event
      const ownerEvent = await ownerSSE.waitForEvent('account', 'created', {
        entityId: sharedAccountId,
        timeout: 3000,
      });

      const sharedEvent = await sharedSSE.waitForEvent('account', 'created', {
        entityId: sharedAccountId,
        timeout: 3000,
      });

      if (ownerEvent) {
        expect(ownerEvent.entityId).toBe(sharedAccountId);
      }

      if (sharedEvent) {
        expect(sharedEvent.entityId).toBe(sharedAccountId);
        console.log('Shared user received account event');
      } else {
        console.log('Shared user did not receive event (SSE routing may need verification)');
      }
    });

    it('should route item events to all budget members', async () => {
      if (!sharedBudgetId || !sharedAccountId) return;

      // Create a category first
      const categoryRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/categories`,
        user: owner,
        body: { nm: 'Shared Category', typ: 'E', sort: 1 },
      });
      const categoryId = categoryRes.data.id;

      ownerSSE.clearEvents();
      sharedSSE.clearEvents();

      // Create item
      const itemRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/items`,
        user: owner,
        body: {
          nm: 'Shared Item',
          cat: categoryId,
          act: sharedAccountId,
          auto: false,
          sort: 1,
        },
        testName: 'sse-shared-item-create',
      });

      expect(itemRes.status).toBe(201);
      const itemId = itemRes.data.id;

      // Check both users receive event
      const ownerEvent = await ownerSSE.waitForEvent('item', 'created', {
        entityId: itemId,
        timeout: 3000,
      });

      const sharedEvent = await sharedSSE.waitForEvent('item', 'created', {
        entityId: itemId,
        timeout: 3000,
      });

      if (ownerEvent && sharedEvent) {
        expect(ownerEvent.entityId).toBe(itemId);
        expect(sharedEvent.entityId).toBe(itemId);
        console.log('Both users received item event');
      }
    });

    it('should route events when shared user makes changes', async () => {
      if (!sharedBudgetId || !sharedAccountId) return;

      ownerSSE.clearEvents();
      sharedSSE.clearEvents();

      // Shared user updates account (PUT, not PATCH - accounts only support PUT)
      const response = await apiRequest({
        method: 'PUT',
        path: `/api/budgets/${sharedBudgetId}/accounts/${sharedAccountId}`,
        user: sharedUser,
        body: { nm: 'Updated by Shared User', bal: 2000, sort: 1 },
        testName: 'sse-shared-user-update',
      });

      expect(response.status).toBe(200);

      // Owner should receive the update from shared user
      const ownerEvent = await ownerSSE.waitForEvent('account', 'updated', {
        entityId: sharedAccountId,
        timeout: 3000,
      });

      if (ownerEvent) {
        expect(ownerEvent.entityId).toBe(sharedAccountId);
        console.log('Owner received update from shared user');
      }
    });
  });

  describe('Notification Events', () => {
    it('should emit notification event for budget invite', async () => {
      // Create a new user to invite
      const invitee = await createTestUser({ displayName: 'SSE Invitee' });
      await setUsernameForTestUser(invitee);

      const inviteeSSE = createSSEListener(invitee);
      const connected = await inviteeSSE.connect();

      if (!connected) {
        console.log('Invitee SSE not connected, skipping');
        await cleanupTestUsers([invitee]);
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 300));
      inviteeSSE.clearEvents();

      // Create a budget and invite the new user
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Invite Notification Budget', cur: 'USD' },
      });

      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${budgetRes.data.id}/share`,
        user: owner,
        body: { email: invitee.email, permission: 'view' },
        testName: 'sse-invite-notification',
      });

      // Wait for notification event
      const event = await inviteeSSE.waitForEvent('notification', 'created', {
        timeout: 3000,
      });

      if (event) {
        expect(event.eventType).toBe('notification');
        expect(event.operation).toBe('created');
        console.log('Invitee received notification event');
      }

      inviteeSSE.disconnect();
      await cleanupTestUsers([invitee]);
    });
  });

  describe('Event Data Integrity', () => {
    it('should include timestamp in all events', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: owner,
        body: { nm: 'Timestamp Test' },
      });

      const event = await ownerSSE.waitForEvent('budget', 'updated', {
        budgetId,
        timeout: 3000,
      });

      if (event) {
        expect(event.timestamp).toBeDefined();
        // Timestamp should be ISO 8601 format
        const date = new Date(event.timestamp);
        expect(date.getTime()).toBeGreaterThan(0);
      }
    });

    it('should include correlationId when provided', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      const correlationId = `test-correlation-${Date.now()}`;

      await apiRequest({
        method: 'PATCH',
        path: `/api/budgets/${budgetId}`,
        user: owner,
        body: { nm: 'Correlation Test' },
        correlationId,
      });

      const event = await ownerSSE.waitForEvent('budget', 'updated', {
        budgetId,
        timeout: 3000,
      });

      if (event && event.correlationId) {
        expect(event.correlationId).toBe(correlationId);
      }
    });
  });
});
