/**
 * SSE Reliability v2.8 Integration Tests
 *
 * Tests for the event acknowledgment system, pending event storage,
 * and public vs private budget event handling.
 *
 * Features tested:
 * - Event ID (UUID) in all events
 * - Event acknowledgment endpoint (POST /api/sse/ack)
 * - Pending events storage and retrieval
 * - Public budget fire-and-forget behavior
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import {
  apiRequest,
  setUsernameForTestUser,
  acceptBudgetInvite,
  createSSEListener,
  db,
  redis,
} from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import type { SSEEventListener } from './utils/test-helpers';

describe('SSE Reliability v2.8', () => {
  let owner: TestUser;
  let sharedUser: TestUser;
  let ownerSSE: SSEEventListener;
  let budgetId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({ displayName: 'SSE Reliability Owner' });
    sharedUser = await createTestUser({
      displayName: 'SSE Reliability Shared',
    });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(sharedUser);

    await db.grantPremiumByFirebaseUid(owner.uid);

    // Connect SSE for owner
    ownerSSE = createSSEListener(owner);
    const ownerConnected = await ownerSSE.connect();

    if (!ownerConnected) {
      throw new Error(
        'SSE connection required for tests. Ensure the backend server is running.',
      );
    }

    // Wait for connection to stabilize
    await new Promise((resolve) => setTimeout(resolve, 500));

    // Create a test budget for general tests (private by default)
    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'SSE Reliability Test Budget', cur: 'USD' },
      testName: 'sse-reliability-create-budget',
    });
    budgetId = budgetRes.data.id;

    // Clear events from setup
    ownerSSE.clearEvents();
  });

  afterAll(async () => {
    ownerSSE?.disconnect();
    await cleanupTestUsers([owner, sharedUser]);
    await redis.close();
    await db.close();
  });

  describe('Event ID', () => {
    it('should include eventId (UUID) in all events', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      // Create an account to trigger an event
      const response = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
        body: { nm: 'Event ID Test Account', bal: 1000, sort: 1 },
        testName: 'sse-reliability-eventid-test',
      });

      expect(response.status).toBe(201);
      const accountId = response.data.id;

      const event = await ownerSSE.waitForEvent('account', 'created', {
        entityId: accountId,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      expect(event!.metadata).toBeDefined();
      expect(event!.metadata!.eventId).toBeDefined();

      // eventId should be a valid UUID v4
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      expect(event!.metadata!.eventId).toMatch(uuidRegex);
    });

    it('should have unique eventId for each event', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      // Create two categories to generate two events
      const cat1Res = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
        body: { nm: 'Unique ID Test 1', typ: 'E', sort: 1 },
        testName: 'sse-reliability-unique-id-1',
      });

      const cat2Res = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
        body: { nm: 'Unique ID Test 2', typ: 'E', sort: 2 },
        testName: 'sse-reliability-unique-id-2',
      });

      expect(cat1Res.status).toBe(201);
      expect(cat2Res.status).toBe(201);

      // Wait for both events
      const event1 = await ownerSSE.waitForEvent('category', 'created', {
        entityId: cat1Res.data.id,
        timeout: 3000,
      });

      const event2 = await ownerSSE.waitForEvent('category', 'created', {
        entityId: cat2Res.data.id,
        timeout: 3000,
      });

      expect(event1).toBeDefined();
      expect(event2).toBeDefined();
      expect(event1!.metadata!.eventId).not.toBe(event2!.metadata!.eventId);
    });
  });

  describe('Event Acknowledgment Endpoint', () => {
    it('should return 200 when acknowledging valid eventIds', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      // Create an account to get an event with eventId
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
        body: { nm: 'ACK Test Account', bal: 500, sort: 10 },
        testName: 'sse-reliability-ack-test',
      });

      expect(accountRes.status).toBe(201);

      const event = await ownerSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      const eventId = event!.metadata!.eventId;

      // Acknowledge the event
      const ackResponse = await apiRequest<{ acknowledged: number }>({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: [eventId] },
        testName: 'sse-reliability-ack',
      });

      expect(ackResponse.status).toBe(200);
      expect(ackResponse.data.acknowledged).toBe(1);
    });

    it('should require authentication', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/sse/ack',
        body: { eventIds: ['fake-event-id'] },
        testName: 'sse-reliability-ack-noauth',
      });

      expect(response.status).toBe(401);
    });

    it('should return 400 for empty eventIds array', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: [] },
        testName: 'sse-reliability-ack-empty',
      });

      expect(response.status).toBe(400);
    });

    it('should be idempotent (ACKing same event twice succeeds)', async () => {
      if (!budgetId) return;

      ownerSSE.clearEvents();

      // Create a category to get an event
      const catRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
        body: { nm: 'Idempotent ACK Test', typ: 'E', sort: 20 },
        testName: 'sse-reliability-idempotent-ack',
      });

      expect(catRes.status).toBe(201);

      const event = await ownerSSE.waitForEvent('category', 'created', {
        entityId: catRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      const eventId = event!.metadata!.eventId;

      // ACK first time
      const ack1 = await apiRequest<{ acknowledged: number }>({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: [eventId] },
        testName: 'sse-reliability-ack-first',
      });

      expect(ack1.status).toBe(200);

      // ACK second time (should still succeed - idempotent)
      const ack2 = await apiRequest<{ acknowledged: number }>({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: [eventId] },
        testName: 'sse-reliability-ack-second',
      });

      expect(ack2.status).toBe(200);
    });

    it('should handle non-existent eventIds gracefully', async () => {
      // ACKing a non-existent event should succeed (idempotent)
      const response = await apiRequest<{ acknowledged: number }>({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: ['00000000-0000-0000-0000-000000000000'] },
        testName: 'sse-reliability-ack-nonexistent',
      });

      expect(response.status).toBe(200);
      expect(response.data.acknowledged).toBe(1);
    });

    it('should return 400 for invalid UUID format', async () => {
      const response = await apiRequest({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: ['not-a-valid-uuid'] },
        testName: 'sse-reliability-ack-invalid-uuid',
      });

      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty('error', 'Invalid eventId format');
    });

    it('should return 400 for too many eventIds (>100)', async () => {
      // Generate 101 valid UUIDs
      const tooManyIds = Array.from(
        { length: 101 },
        (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
      );

      const response = await apiRequest({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: tooManyIds },
        testName: 'sse-reliability-ack-too-many',
      });

      expect(response.status).toBe(400);
      expect(response.data).toHaveProperty(
        'error',
        'Too many eventIds (max 100)',
      );
    });

    it('should accept exactly 100 eventIds', async () => {
      // Generate exactly 100 valid UUIDs
      const exactlyHundredIds = Array.from(
        { length: 100 },
        (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
      );

      const response = await apiRequest<{ acknowledged: number }>({
        method: 'POST',
        path: '/api/sse/ack',
        user: owner,
        body: { eventIds: exactlyHundredIds },
        testName: 'sse-reliability-ack-exactly-100',
      });

      expect(response.status).toBe(200);
      expect(response.data.acknowledged).toBe(100);
    });
  });

  describe('Pending Events', () => {
    let sharedBudgetId: string;
    let sharedSSE: SSEEventListener;

    beforeAll(async () => {
      // Create a budget and share it for pending events tests (private by default)
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Pending Events Test Budget', cur: 'USD' },
        testName: 'sse-reliability-pending-create-budget',
      });
      sharedBudgetId = budgetRes.data.id;

      // Share with sharedUser
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/share`,
        user: owner,
        body: { email: sharedUser.email, permission: 'edit' },
        testName: 'sse-reliability-pending-share',
      });

      await acceptBudgetInvite(sharedUser, sharedBudgetId);

      // Clear any existing pending events for sharedUser
      await redis.clearPendingEvents(sharedUser.uid);
    });

    afterAll(async () => {
      sharedSSE?.disconnect();
    });

    it('should store events as pending for shared budget users', async () => {
      // Connect sharedUser to SSE to receive events
      sharedSSE = createSSEListener(sharedUser);
      const connected = await sharedSSE.connect();
      expect(connected).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 300));
      sharedSSE.clearEvents();

      // Clear pending events before test
      await redis.clearPendingEvents(sharedUser.uid);

      // Owner creates an account (triggers event to both users)
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/accounts`,
        user: owner,
        body: { nm: 'Pending Event Test Account', bal: 1000, sort: 1 },
        testName: 'sse-reliability-pending-account',
      });

      expect(accountRes.status).toBe(201);

      // Wait for event to be received
      const event = await sharedSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      const eventId = event!.metadata!.eventId;

      // Give Redis time to store the pending event
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Verify pending event was stored
      const hasPending = await redis.hasPendingEvent(sharedUser.uid, eventId);
      expect(hasPending).toBe(true);

      // Verify TTL is set (should be around 300 seconds / 5 minutes)
      const ttl = await redis.getPendingEventTTL(sharedUser.uid, eventId);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(300);

      sharedSSE.disconnect();
    });

    it('should remove events from pending after ACK', async () => {
      // Connect sharedUser to SSE
      sharedSSE = createSSEListener(sharedUser);
      const connected = await sharedSSE.connect();
      expect(connected).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 300));
      sharedSSE.clearEvents();
      await redis.clearPendingEvents(sharedUser.uid);

      // Owner creates a category (triggers event)
      const catRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/categories`,
        user: owner,
        body: { nm: 'Pending ACK Test Category', typ: 'E', sort: 5 },
        testName: 'sse-reliability-pending-ack-cat',
      });

      expect(catRes.status).toBe(201);

      // Wait for event
      const event = await sharedSSE.waitForEvent('category', 'created', {
        entityId: catRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      const eventId = event!.metadata!.eventId;

      // Give Redis time to store
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Verify pending event exists
      const hasPendingBefore = await redis.hasPendingEvent(
        sharedUser.uid,
        eventId,
      );
      expect(hasPendingBefore).toBe(true);

      // ACK the event
      const ackRes = await apiRequest({
        method: 'POST',
        path: '/api/sse/ack',
        user: sharedUser,
        body: { eventIds: [eventId] },
        testName: 'sse-reliability-pending-ack',
      });

      expect(ackRes.status).toBe(200);

      // Verify pending event is removed
      const hasPendingAfter = await redis.hasPendingEvent(
        sharedUser.uid,
        eventId,
      );
      expect(hasPendingAfter).toBe(false);

      sharedSSE.disconnect();
    });

    it('should replay pending events on reconnection', async () => {
      // Clear any old pending events
      await redis.clearPendingEvents(sharedUser.uid);

      // Connect sharedUser first
      sharedSSE = createSSEListener(sharedUser);
      const connected = await sharedSSE.connect();
      expect(connected).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 300));
      sharedSSE.clearEvents();

      // Owner creates an account while sharedUser is connected
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${sharedBudgetId}/accounts`,
        user: owner,
        body: { nm: 'Reconnection Test Account', bal: 2000, sort: 10 },
        testName: 'sse-reliability-reconnect-account',
      });

      expect(accountRes.status).toBe(201);

      // Wait for event
      const originalEvent = await sharedSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(originalEvent).toBeDefined();
      const eventId = originalEvent!.metadata!.eventId;

      // Give Redis time to store
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Verify pending event exists (not yet ACKed)
      const hasPending = await redis.hasPendingEvent(sharedUser.uid, eventId);
      expect(hasPending).toBe(true);

      // Disconnect and reconnect
      sharedSSE.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Reconnect
      sharedSSE = createSSEListener(sharedUser);
      const reconnected = await sharedSSE.connect();
      expect(reconnected).toBe(true);

      // Wait for pending events to be replayed
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Check that the event was replayed
      const replayedEvent = await sharedSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(replayedEvent).toBeDefined();
      expect(replayedEvent!.entityId).toBe(accountRes.data.id);

      sharedSSE.disconnect();
    });
  });

  describe('Public Budget Fire-and-Forget', () => {
    let publicBudgetId: string;

    beforeAll(async () => {
      // Create a budget to make public
      const budgetRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: '/api/budgets',
        user: owner,
        body: { nm: 'Public Budget Test', cur: 'USD' },
        testName: 'sse-reliability-public-create',
      });
      publicBudgetId = budgetRes.data.id;

      // Make it public using the dedicated endpoint
      await apiRequest({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/make-public`,
        user: owner,
        testName: 'sse-reliability-public-make-public',
      });

      ownerSSE.clearEvents();
    });

    it('should set skipPendingStorage=true for public budget events', async () => {
      ownerSSE.clearEvents();

      // Create an account in the public budget
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/accounts`,
        user: owner,
        body: { nm: 'Public Budget Account', bal: 500, sort: 1 },
        testName: 'sse-reliability-public-account',
      });

      expect(accountRes.status).toBe(201);

      const event = await ownerSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      expect(event!.metadata).toBeDefined();
      expect(event!.metadata!.skipPendingStorage).toBe(true);
    });

    it('should NOT store pending events for public budget viewers', async () => {
      // Clear pending events for owner
      await redis.clearPendingEvents(owner.uid);

      ownerSSE.clearEvents();

      // Create a category in the public budget
      const catRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${publicBudgetId}/categories`,
        user: owner,
        body: { nm: 'Public Budget Category', typ: 'E', sort: 1 },
        testName: 'sse-reliability-public-category',
      });

      expect(catRes.status).toBe(201);

      const event = await ownerSSE.waitForEvent('category', 'created', {
        entityId: catRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      const eventId = event!.metadata!.eventId;

      // Give Redis time to potentially store the event
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Verify NO pending event was stored (fire-and-forget)
      const hasPending = await redis.hasPendingEvent(owner.uid, eventId);
      expect(hasPending).toBe(false);
    });

    it('should set skipPendingStorage=false for private budget events', async () => {
      // Use the original private budget
      ownerSSE.clearEvents();

      // Create an account in the private budget
      const accountRes = await apiRequest<{ id: string }>({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
        body: { nm: 'Private Budget Account', bal: 750, sort: 50 },
        testName: 'sse-reliability-private-account',
      });

      expect(accountRes.status).toBe(201);

      const event = await ownerSSE.waitForEvent('account', 'created', {
        entityId: accountRes.data.id,
        timeout: 3000,
      });

      expect(event).toBeDefined();
      expect(event!.metadata).toBeDefined();
      // For private budgets, skipPendingStorage should be false or undefined
      expect(event!.metadata!.skipPendingStorage).toBeFalsy();
    });
  });
});
