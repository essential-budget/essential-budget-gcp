/**
 * Version Conflict Integration Tests - Phase 5: Optimistic Updates
 *
 * Tests for optimistic locking behavior across all entities.
 * Verifies 409 Conflict responses with current version and data.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import {
  createTestUser,
  cleanupTestUsers,
  type TestUser,
} from './utils/test-auth';
import { setUsernameForTestUser, db } from './utils/test-helpers';

const BASE_URL =
  process.env.API_URL ||
  (process.env.TEST_PORT
    ? `http://localhost:${process.env.TEST_PORT}`
    : 'http://localhost:3456');

// Helper to generate correlation ID for each test
function generateTestCorrelationId(testName?: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);
  const prefix = testName
    ? testName.replace(/\s+/g, '-').toLowerCase()
    : 'test';
  return `${prefix}-${timestamp}-${random}`;
}

// Helper to make REAL API requests
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function apiCall<T = any>(options: {
  method: string;
  path: string;
  body?: unknown;
  token?: string;
  expectedStatus?: number;
  correlationId?: string;
}): Promise<{ status: number; data: T; correlationId?: string }> {
  const correlationId = options.correlationId || generateTestCorrelationId();

  const response = await fetch(`${BASE_URL}${options.path}`, {
    method: options.method,
    headers: {
      'Content-Type': 'application/json',
      'X-Correlation-Id': correlationId,
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let data;
  const contentType = response.headers.get('content-type');
  if (contentType?.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  const responseCorrelationId = response.headers.get('x-correlation-id');

  if (options.expectedStatus !== undefined) {
    if (response.status !== options.expectedStatus) {
      console.log(
        `Expected status ${options.expectedStatus}, but got ${response.status}. Response:`,
        data,
      );
    }
    expect(response.status).toBe(options.expectedStatus);
  }

  return {
    status: response.status,
    data: data as T,
    correlationId: responseCorrelationId || correlationId,
  };
}

// Helper to create budget with account and category for item tests
async function createBudgetWithDependencies(
  token: string,
  prefix: string,
): Promise<{ budgetId: string; accountId: string; categoryId: string }> {
  // Create budget
  const budgetRes = await apiCall({
    method: 'POST',
    path: '/api/budgets',
    body: { nm: `${prefix} ${Date.now()}` },
    token,
    expectedStatus: 201,
  });
  const budgetId = budgetRes.data.id;

  // Create account
  const accountRes = await apiCall({
    method: 'POST',
    path: `/api/budgets/${budgetId}/accounts`,
    body: { nm: 'Test Account', bal: 1000, sort: 1 },
    token,
    expectedStatus: 201,
  });
  const accountId = accountRes.data.id;

  // Create category
  const categoryRes = await apiCall({
    method: 'POST',
    path: `/api/budgets/${budgetId}/categories`,
    body: { nm: 'Test Category', typ: 'E' },
    token,
    expectedStatus: 201,
  });
  const categoryId = categoryRes.data.id;

  return { budgetId, accountId, categoryId };
}

describe('Version Conflict Integration Tests', () => {
  let testUser1: TestUser;
  let testUser2: TestUser;

  beforeAll(async () => {
    // Clean up any leftover test users
    await db.cleanupTestUsers();

    // Create test users
    testUser1 = await createTestUser({
      email: `version-test-1-${Date.now()}@test.com`,
      displayName: 'Version Test User 1',
    });

    testUser2 = await createTestUser({
      email: `version-test-2-${Date.now()}@test.com`,
      displayName: 'Version Test User 2',
    });

    // Set usernames (creates PostgreSQL users)
    await setUsernameForTestUser(testUser1);
    await setUsernameForTestUser(testUser2);

    // Grant premium to test users
    await db.grantPremiumByFirebaseUid(testUser1.uid);
    await db.grantPremiumByFirebaseUid(testUser2.uid);
  });

  afterAll(async () => {
    await db.close();
    if (testUser1 && testUser2) {
      await cleanupTestUsers([testUser1, testUser2]);
    }
  });

  // Clear budget creation log before each test
  beforeEach(async () => {
    if (testUser1) await db.clearBudgetCreationLog(testUser1.uid);
    if (testUser2) await db.clearBudgetCreationLog(testUser2.uid);
  });

  describe('Item Version Conflicts', () => {
    it('should return 409 Conflict when updating item with stale version', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(
          testUser1.token,
          'Version Test Budget',
        );

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Test Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;
      expect(itemRes.data.ver).toBe(1);

      // First update succeeds (version 1 -> 2)
      const firstUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'Updated Name', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(firstUpdate.data.ver).toBe(2);

      // Second update with stale version should fail
      const staleUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'Another Update', ver: 1 }, // Stale version
        token: testUser1.token,
      });

      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.data.code).toBe('VERSION_CONFLICT');
      expect(staleUpdate.data.currentVersion).toBe(2);
      expect(staleUpdate.data.currentData).toBeDefined();
      expect(staleUpdate.data.currentData.nm).toBe('Updated Name');

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });

    it('should succeed when updating item with current version', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(
          testUser1.token,
          'Version Test Budget',
        );

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Test Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // First update
      const firstUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'First Update', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(firstUpdate.data.ver).toBe(2);

      // Second update with correct version
      const secondUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'Second Update', ver: 2 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(secondUpdate.data.ver).toBe(3);
      expect(secondUpdate.data.nm).toBe('Second Update');

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });

    it('should increment version on each update', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(
          testUser1.token,
          'Version Increment Test',
        );

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Test Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;
      expect(itemRes.data.ver).toBe(1);

      // Multiple sequential updates
      for (let i = 1; i <= 5; i++) {
        const update = await apiCall({
          method: 'PUT',
          path: `/api/budgets/${budgetId}/flows/${itemId}`,
          body: { nm: `Update ${i}`, ver: i },
          token: testUser1.token,
          expectedStatus: 200,
        });
        expect(update.data.ver).toBe(i + 1);
      }

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Account Version Conflicts', () => {
    it('should return 409 Conflict when updating account with stale version', async () => {
      // Create budget
      const budgetRes = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        body: { nm: `Account Version Test ${Date.now()}` },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const budgetId = budgetRes.data.id;

      // Create account
      const accountRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        body: { nm: 'Test Account', bal: 1000, sort: 1 },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const accountId = accountRes.data.id;
      expect(accountRes.data.ver).toBe(1);

      // First update
      const firstUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { nm: 'Updated Account', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(firstUpdate.data.ver).toBe(2);

      // Stale update
      const staleUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { nm: 'Stale Update', ver: 1 },
        token: testUser1.token,
      });

      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.data.code).toBe('VERSION_CONFLICT');
      expect(staleUpdate.data.currentVersion).toBe(2);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Category Version Conflicts', () => {
    it('should return 409 Conflict when updating category with stale version', async () => {
      // Create budget
      const budgetRes = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        body: { nm: `Category Version Test ${Date.now()}` },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const budgetId = budgetRes.data.id;

      // Create category
      const categoryRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/categories`,
        body: { nm: 'Test Category', typ: 'E' },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const categoryId = categoryRes.data.id;
      expect(categoryRes.data.ver).toBe(1);

      // First update
      const firstUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/categories/${categoryId}`,
        body: { nm: 'Updated Category', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(firstUpdate.data.ver).toBe(2);

      // Stale update
      const staleUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/categories/${categoryId}`,
        body: { nm: 'Stale Update', ver: 1 },
        token: testUser1.token,
      });

      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.data.code).toBe('VERSION_CONFLICT');
      expect(staleUpdate.data.currentVersion).toBe(2);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Budget Version Conflicts', () => {
    it('should return 409 Conflict when updating budget with stale version', async () => {
      // Create budget
      const budgetRes = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        body: { nm: `Budget Version Test ${Date.now()}` },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const budgetId = budgetRes.data.id;
      expect(budgetRes.data.ver).toBe(1);

      // First update
      const firstUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}`,
        body: { nm: 'Updated Budget', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(firstUpdate.data.ver).toBe(2);

      // Stale update
      const staleUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}`,
        body: { nm: 'Stale Update', ver: 1 },
        token: testUser1.token,
      });

      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.data.code).toBe('VERSION_CONFLICT');
      expect(staleUpdate.data.currentVersion).toBe(2);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Concurrent Updates (Race Condition)', () => {
    it('should handle concurrent updates - one wins, one conflicts', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(testUser1.token, 'Concurrent Test');

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Concurrent Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // Simulate two concurrent updates starting at the same version
      const [result1, result2] = await Promise.all([
        apiCall({
          method: 'PUT',
          path: `/api/budgets/${budgetId}/flows/${itemId}`,
          body: { nm: 'Update A', ver: 1 },
          token: testUser1.token,
          correlationId: generateTestCorrelationId('update-a'),
        }),
        apiCall({
          method: 'PUT',
          path: `/api/budgets/${budgetId}/flows/${itemId}`,
          body: { nm: 'Update B', ver: 1 },
          token: testUser1.token,
          correlationId: generateTestCorrelationId('update-b'),
        }),
      ]);

      // Exactly one should succeed, one should conflict
      const statuses = [result1.status, result2.status].sort();
      expect(statuses).toEqual([200, 409]);

      // The successful one should have version 2
      const winner = result1.status === 200 ? result1 : result2;
      expect(winner.data.ver).toBe(2);

      // The loser should have conflict info
      const loser = result1.status === 409 ? result1 : result2;
      expect(loser.data.code).toBe('VERSION_CONFLICT');
      expect(loser.data.currentVersion).toBe(2);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Multi-User Version Conflicts', () => {
    it('should detect conflict when two users edit same item', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(testUser1.token, 'Multi-User Test');

      // Share budget with user 2
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        body: { email: testUser2.email, permission: 'edit' },
        token: testUser1.token,
        expectedStatus: 201,
      });

      // User 2 accepts invite
      const invitesRes = await apiCall({
        method: 'GET',
        path: '/api/invites',
        token: testUser2.token,
      });

      if (invitesRes.data.invites && invitesRes.data.invites.length > 0) {
        const invite = invitesRes.data.invites.find(
          (inv: { budgetId: string }) => inv.budgetId === budgetId,
        );
        if (invite) {
          await apiCall({
            method: 'POST',
            path: `/api/invites/${invite.inviteId}/respond`,
            body: { action: 'accept' },
            token: testUser2.token,
          });
        }
      }

      // Create item as user 1 with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Shared Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // User 1 updates item
      const userAUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'User 1 Edit', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(userAUpdate.data.ver).toBe(2);

      // User 2 tries to update with stale version
      const userBUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'User 2 Edit', ver: 1 }, // Stale!
        token: testUser2.token,
      });

      expect(userBUpdate.status).toBe(409);
      expect(userBUpdate.data.code).toBe('VERSION_CONFLICT');
      expect(userBUpdate.data.currentVersion).toBe(2);
      expect(userBUpdate.data.currentData.nm).toBe('User 1 Edit');

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Backward Compatibility - Update Without Version', () => {
    it('should succeed when updating item without ver field', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(testUser1.token, 'No Version Test');

      // Create item
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Test Item', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // Update WITHOUT ver field - should succeed (backward compatibility)
      const updateRes = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        body: { nm: 'Updated Without Version' },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(updateRes.data.nm).toBe('Updated Without Version');

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Account Balance-Only Version Conflicts', () => {
    it('should return 409 when updating account balance with stale version', async () => {
      // Create budget
      const budgetRes = await apiCall({
        method: 'POST',
        path: '/api/budgets',
        body: { nm: `Balance Version Test ${Date.now()}` },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const budgetId = budgetRes.data.id;

      // Create account
      const accountRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/accounts`,
        body: { nm: 'Balance Test', bal: 1000, sort: 1 },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const accountId = accountRes.data.id;

      // Update name (increments version 1 -> 2)
      await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { nm: 'Renamed', ver: 1 },
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Try balance-only update with stale version
      const staleUpdate = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { bal: 5000, ver: 1 }, // Stale version
        token: testUser1.token,
      });

      expect(staleUpdate.status).toBe(409);
      expect(staleUpdate.data.code).toBe('VERSION_CONFLICT');

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Account edits after a resolve and between two editors (R005)', () => {
    /** Share `budgetId` with user 2 as an editor and accept the invite. */
    async function shareWithEditor(budgetId: string) {
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/share`,
        body: { email: testUser2.email, permission: 'edit' },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const invitesRes = await apiCall({
        method: 'GET',
        path: '/api/invites',
        token: testUser2.token,
        expectedStatus: 200,
      });
      const invite = invitesRes.data.invites.find(
        (inv: { budgetId: string }) => inv.budgetId === budgetId,
      );
      expect(invite).toBeDefined();
      await apiCall({
        method: 'POST',
        path: `/api/invites/${invite.inviteId}/respond`,
        body: { action: 'accept' },
        token: testUser2.token,
        expectedStatus: 200,
      });
    }

    async function readAccount(budgetId: string, accountId: string) {
      const res = await apiCall({
        method: 'GET',
        path: `/api/budgets/${budgetId}/accounts`,
        token: testUser1.token,
        expectedStatus: 200,
      });
      return res.data.accounts.find(
        (a: { id: string }) => a.id === accountId,
      ) as { id: string; bal: number; ver: number };
    }

    it('resolve returns the account with its new version, and a save with that version succeeds', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(testUser1.token, 'Resolve Version');
      const before = await readAccount(budgetId, accountId);

      const on = new Date().toISOString().slice(0, 10);
      const flowRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: {
          nm: 'Phone',
          act: accountId,
          cat: categoryId,
          sch: [{ amt: 250, rep: false, on }],
        },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const flow = flowRes.data;

      const resolveRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/${flow.id}/resolve-event`,
        body: {
          flowEvent: {
            schId: flow.sch[0].id,
            pos: 1,
            dueOn: flow.sch[0].on,
            amt: 250,
            item: { id: flow.id, act: accountId, cat: categoryId },
          },
          status: 'R',
        },
        token: testUser1.token,
        expectedStatus: 200,
      });

      // The re-read account: balance moved, version bumped past `before`.
      expect(resolveRes.data.accounts).toHaveLength(1);
      const reread = resolveRes.data.accounts[0];
      expect(reread.id).toBe(accountId);
      expect(reread.bal).toBe(before.bal - 250);
      expect(reread.ver).toBeGreaterThan(before.ver);
      expect(reread).toEqual(
        expect.objectContaining(await readAccount(budgetId, accountId)),
      );

      // The planner's balance edit sends the version it now holds: accepted.
      const save = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { bal: 5000, ver: reread.ver },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(save.data.bal).toBe(5000);
      expect(save.data.ver).toBe(reread.ver + 1);

      // The pre-resolve version is stale, and is rejected without a write.
      const stale = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { bal: 7000, ver: before.ver },
        token: testUser1.token,
      });
      expect(stale.status).toBe(409);
      expect((await readAccount(budgetId, accountId)).bal).toBe(5000);

      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });

    it('two editors read version N; the first save wins and the second gets 409 with the balance unchanged', async () => {
      const { budgetId, accountId } = await createBudgetWithDependencies(
        testUser1.token,
        'Two Editors Balance',
      );
      await shareWithEditor(budgetId);

      // Both clients open the editor on the same version.
      const opened = await readAccount(budgetId, accountId);
      const openedByUser2 = (
        await apiCall({
          method: 'GET',
          path: `/api/budgets/${budgetId}/accounts`,
          token: testUser2.token,
          expectedStatus: 200,
        })
      ).data.accounts.find((a: { id: string }) => a.id === accountId);
      expect(openedByUser2.ver).toBe(opened.ver);

      const first = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { bal: 2000, ver: opened.ver },
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(first.data.ver).toBe(opened.ver + 1);

      const second = await apiCall({
        method: 'PUT',
        path: `/api/budgets/${budgetId}/accounts/${accountId}`,
        body: { bal: 3000, ver: opened.ver },
        token: testUser2.token,
      });
      expect(second.status).toBe(409);
      expect(second.data.code).toBe('VERSION_CONFLICT');
      expect(second.data.currentVersion).toBe(opened.ver + 1);
      expect(second.data.currentData.bal).toBe(2000);

      const after = await readAccount(budgetId, accountId);
      expect(after.bal).toBe(2000);
      expect(after.ver).toBe(opened.ver + 1);

      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });

  describe('Delete Operations', () => {
    it('should succeed when deleting item regardless of version', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(testUser1.token, 'Delete Test');

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'To Delete', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // Delete should work without version
      const deleteRes = await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });
      expect(deleteRes.data.success).toBe(true);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });

    it('should return 404 when deleting already deleted item', async () => {
      const { budgetId, accountId, categoryId } =
        await createBudgetWithDependencies(
          testUser1.token,
          'Double Delete Test',
        );

      // Create item with valid account and category
      const itemRes = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows`,
        body: { nm: 'Double Delete', act: accountId, cat: categoryId },
        token: testUser1.token,
        expectedStatus: 201,
      });
      const itemId = itemRes.data.id;

      // First delete succeeds
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser1.token,
        expectedStatus: 200,
      });

      // Second delete should 404
      const secondDelete = await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}/flows/${itemId}`,
        token: testUser1.token,
      });
      expect(secondDelete.status).toBe(404);

      // Cleanup
      await apiCall({
        method: 'DELETE',
        path: `/api/budgets/${budgetId}`,
        token: testUser1.token,
      });
    });
  });
});
