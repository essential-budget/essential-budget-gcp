/**
 * Item Schedule Updates Integration Tests
 *
 * Critical tests for updating item schedules - verifies that all schedule fields
 * are properly persisted when updating items. This test suite was created after
 * a bug where schedule IDs were being lost during updates due to a schema mismatch.
 *
 * Tests cover:
 * - Updating individual schedule fields (amount, frequency, dates, days)
 * - Updating schedules while preserving id, res, del fields
 * - Converting between schedule types (weekly <-> monthly <-> one-time)
 * - Adding/removing schedules from items
 * - Multi-schedule item updates
 * - Starting position (startPos) persistence and updates
 * - Clearing res/del arrays when timing changes (explicit empty array clearing)
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { spyOn } from 'bun:test';
import { randomBytes } from 'crypto';
import { analyzeScheduleChange, type FlowEventChange } from '@my-eb-app/shared';
import { createFlowRepository } from '../src/repositories/flow.repository';
import { redisService } from '../src/services/redis';

const BASE_URL =
  process.env.API_URL ||
  `http://localhost:${process.env.TEST_PORT || process.env.PORT || 3456}`;
const USE_EMULATOR = process.env.USE_FIREBASE_EMULATOR === 'true';

// Test data storage
let testUser: { token: string; uid: string; email: string; pgUserId?: string };
let budgetId: string;
let accountId: string;
let categoryId: string;

// Helper function for API calls
async function apiCall(options: {
  method: string;
  path: string;
  token?: string;
  body?: unknown;
  expectedStatus?: number;
}): Promise<{ status: number; data: unknown }> {
  const url = `${BASE_URL}${options.path}`;
  const correlationId = `test-schedule-${Date.now()}-${Math.random().toString(36).substring(7)}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-Id': correlationId,
  };

  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const response = await globalThis.fetch(url, {
    method: options.method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const data = await response.json().catch(() => null);

  if (options.expectedStatus && response.status !== options.expectedStatus) {
    console.error(`API call failed: ${options.method} ${options.path}`);
    console.error(
      `Expected status: ${options.expectedStatus}, Got: ${response.status}`,
    );
    console.error('Response:', JSON.stringify(data, null, 2));
    throw new Error(
      `Expected status ${options.expectedStatus} but got ${response.status}`,
    );
  }

  return { status: response.status, data };
}

// Create test user with Firebase emulator
async function createTestUser(
  email: string,
  password: string,
): Promise<{ token: string; uid: string; email: string }> {
  if (!USE_EMULATOR) {
    throw new Error('Test requires Firebase emulator');
  }

  const signUpUrl = `http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;
  await globalThis.fetch(signUpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });

  const signInUrl = `http://localhost:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
  const response = await globalThis.fetch(signInUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });

  const data = (await response.json()) as {
    idToken: string;
    localId: string;
    email: string;
  };
  return { token: data.idToken, uid: data.localId, email: data.email };
}

// Type definitions for test data
interface Schedule {
  id?: string;
  amt: number;
  rep?: boolean;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
  dys?: number[];
  beg?: string;
  end?: string;
  hasEnd?: boolean;
  on?: string;
  res?: number[];
  del?: number[];
  startPos?: number;
}

interface Item {
  id: string;
  nm: string;
  act: string;
  cat: string;
  sch: Schedule[];
  auto?: boolean;
  trk?: boolean;
}

describe('Item Schedule Updates Tests', () => {
  beforeAll(async () => {
    testUser = await createTestUser(
      'schedule-updates-test@example.com',
      'TestPass123!',
    );

    // Create budget
    const budgetResponse = await apiCall({
      method: 'POST',
      path: '/api/budgets',
      token: testUser.token,
      body: { nm: 'Schedule Updates Test Budget', cur: 'USD' },
      expectedStatus: 201,
    });
    const budgetData = budgetResponse.data as { id: string; usr: string };
    budgetId = budgetData.id;
    testUser.pgUserId = budgetData.usr;

    // Create account
    const accountResponse = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      token: testUser.token,
      body: { nm: 'Test Account', bal: 100000, sort: 1 },
      expectedStatus: 201,
    });
    accountId = (accountResponse.data as { id: string }).id;

    // Create category
    const categoryResponse = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      token: testUser.token,
      body: { nm: 'Test Category', typ: 'E' },
      expectedStatus: 201,
    });
    categoryId = (categoryResponse.data as { id: string }).id;
  });

  afterAll(async () => {
    if (testUser.pgUserId) {
      await sql`DELETE FROM flow_event_changes WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM flows WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM categories WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM accounts WHERE budget_id IN (SELECT id FROM budgets WHERE user_id = ${testUser.pgUserId})`;
      await sql`DELETE FROM budgets WHERE user_id = ${testUser.pgUserId}`;
      await sql`DELETE FROM users WHERE id = ${testUser.pgUserId}`;
    }
  });

  // Helper to create a test item
  async function createItem(schedules: Partial<Schedule>[]): Promise<Item> {
    const response = await apiCall({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      token: testUser.token,
      body: {
        nm: `Test Item ${Date.now()}`,
        act: accountId,
        cat: categoryId,
        auto: false,
        trk: false,
        sort: 1,
        sch: schedules,
      },
      expectedStatus: 201,
    });
    return response.data as Item;
  }

  // Helper to get an item
  async function getItem(itemId: string): Promise<Item> {
    const response = await apiCall({
      method: 'GET',
      path: `/api/budgets/${budgetId}/flows/${itemId}`,
      token: testUser.token,
      expectedStatus: 200,
    });
    return response.data as Item;
  }

  // Helper to update an item
  async function updateItem(
    itemId: string,
    updates: Partial<Item>,
  ): Promise<Item> {
    const response = await apiCall({
      method: 'PUT',
      path: `/api/budgets/${budgetId}/flows/${itemId}`,
      token: testUser.token,
      body: updates,
      expectedStatus: 200,
    });
    return response.data as Item;
  }

  describe('Schedule Amount Updates', () => {
    it('should update schedule amount and persist it', async () => {
      // Create item with initial amount
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      const scheduleId = item.sch[0].id;
      expect(scheduleId).toBeDefined();

      // Update amount
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 25000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          },
        ],
      });

      expect(updatedItem.sch[0].amt).toBe(25000);
      // Schedule ID should be preserved when updating in place
      expect(updatedItem.sch[0].id).toBe(scheduleId);

      // Verify persistence by re-fetching
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].amt).toBe(25000);
      expect(fetchedItem.sch[0].id).toBe(scheduleId);
    });

    it('should update amount to zero', async () => {
      const item = await createItem([
        { amt: 5000, rep: true, weekly: false, evy: 1, dts: [15] },
      ]);
      const scheduleId = item.sch[0].id;

      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 0,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
          },
        ],
      });

      expect(updatedItem.sch[0].amt).toBe(0);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].amt).toBe(0);
    });
  });

  describe('Schedule Frequency Updates', () => {
    it('should update from monthly to weekly schedule', async () => {
      // Create monthly schedule
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1, 15],
          beg: new Date().toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Convert to weekly
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: true,
            evy: 1,
            dys: [2, 4, 6], // Mon, Wed, Fri
            beg: new Date().toISOString(),
          },
        ],
      });

      expect(updatedItem.sch[0].weekly).toBe(true);
      expect(updatedItem.sch[0].dys).toEqual([2, 4, 6]);
      // dts should be empty array (API always returns arrays, not undefined)
      expect(updatedItem.sch[0].dts).toEqual([]);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].weekly).toBe(true);
      expect(fetchedItem.sch[0].dys).toEqual([2, 4, 6]);
    });

    it('should update from weekly to monthly schedule', async () => {
      // Create weekly schedule
      const item = await createItem([
        {
          amt: 5000,
          rep: true,
          weekly: true,
          evy: 2,
          dys: [1, 7], // Sun, Sat
          beg: new Date().toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Convert to monthly
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 5000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1, 15, 32], // 1st, 15th, last day
            beg: new Date().toISOString(),
          },
        ],
      });

      expect(updatedItem.sch[0].weekly).toBe(false);
      expect(updatedItem.sch[0].dts).toEqual([1, 15, 32]);
      // dys should be empty array (API always returns arrays, not undefined)
      expect(updatedItem.sch[0].dys).toEqual([]);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].weekly).toBe(false);
      expect(fetchedItem.sch[0].dts).toEqual([1, 15, 32]);
    });

    it('should update to one-time schedule', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      const oneTimeDate = new Date('2025-06-15T12:00:00Z').toISOString();
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 50000,
            rep: false,
            on: oneTimeDate,
          },
        ],
      });

      expect(updatedItem.sch[0].rep).toBe(false);
      expect(updatedItem.sch[0].on).toBeDefined();

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].rep).toBe(false);
    });

    it('should update interval (evy) field', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Change from monthly to quarterly
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 3, // Every 3 months
            dts: [1],
          },
        ],
      });

      expect(updatedItem.sch[0].evy).toBe(3);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].evy).toBe(3);
    });
  });

  describe('Schedule Date Updates', () => {
    it('should update monthly dates (dts)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Update to multiple dates
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [5, 10, 15, 20, 25],
          },
        ],
      });

      expect(updatedItem.sch[0].dts).toEqual([5, 10, 15, 20, 25]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].dts).toEqual([5, 10, 15, 20, 25]);
    });

    it('should update weekly days (dys)', async () => {
      const item = await createItem([
        {
          amt: 5000,
          rep: true,
          weekly: true,
          evy: 1,
          dys: [2], // Monday
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Update to weekdays only
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 5000,
            rep: true,
            weekly: true,
            evy: 1,
            dys: [2, 3, 4, 5, 6], // Mon-Fri
          },
        ],
      });

      expect(updatedItem.sch[0].dys).toEqual([2, 3, 4, 5, 6]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].dys).toEqual([2, 3, 4, 5, 6]);
    });

    it('should update start date (beg)', async () => {
      const originalDate = new Date('2025-01-01T12:00:00Z').toISOString();
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: originalDate,
        },
      ]);
      const scheduleId = item.sch[0].id;

      const newDate = new Date('2025-06-01T12:00:00Z').toISOString();
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            beg: newDate,
          },
        ],
      });

      expect(updatedItem.sch[0].beg).toBeDefined();

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].beg).toBeDefined();
    });

    it('should update end date (end) and hasEnd flag', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: new Date('2025-01-01T12:00:00Z').toISOString(),
          hasEnd: false,
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add end date
      const endDate = new Date('2025-12-31T12:00:00Z').toISOString();
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            beg: new Date('2025-01-01T12:00:00Z').toISOString(),
            hasEnd: true,
            end: endDate,
          },
        ],
      });

      expect(updatedItem.sch[0].hasEnd).toBe(true);
      expect(updatedItem.sch[0].end).toBeDefined();

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].hasEnd).toBe(true);
      expect(fetchedItem.sch[0].end).toBeDefined();
    });
  });

  describe('Schedule Position Arrays (res/del)', () => {
    it('should set and preserve res array when updating schedule', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Set res array via item update
      const itemWithRes = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            res: [0, 1], // Mark positions 0 and 1 as resolved
          },
        ],
      });

      expect(itemWithRes.sch[0].id).toBe(scheduleId);
      expect(itemWithRes.sch[0].res).toContain(0);
      expect(itemWithRes.sch[0].res).toContain(1);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].id).toBe(scheduleId);
      expect(fetchedItem.sch[0].res).toContain(0);
      expect(fetchedItem.sch[0].res).toContain(1);

      // Update amount while preserving res (pass res in update)
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 20000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            res: fetchedItem.sch[0].res,
          },
        ],
      });

      expect(updatedItem.sch[0].id).toBe(scheduleId);
      expect(updatedItem.sch[0].amt).toBe(20000);
      expect(updatedItem.sch[0].res).toContain(0);
      expect(updatedItem.sch[0].res).toContain(1);
    });

    it('should set and preserve del array when updating schedule', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Set del array via item update
      const itemWithDel = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            del: [2, 3],
          },
        ],
      });

      expect(itemWithDel.sch[0].id).toBe(scheduleId);
      expect(itemWithDel.sch[0].del).toContain(2);
      expect(itemWithDel.sch[0].del).toContain(3);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].del).toContain(2);
      expect(fetchedItem.sch[0].del).toContain(3);
    });

    it('should preserve res/del when only updating non-schedule fields', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);

      // Update only item name (not schedules) - schedules should be unchanged
      const updatedItem = await updateItem(item.id, {
        nm: 'Updated Name Only',
      });

      expect(updatedItem.sch[0].id).toBe(item.sch[0].id);
      expect(updatedItem.sch[0].amt).toBe(10000);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.nm).toBe('Updated Name Only');
      expect(fetchedItem.sch[0].amt).toBe(10000);
    });

    it('should have empty res/del arrays on newly created items', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);

      expect(item.sch[0].res).toEqual([]);
      expect(item.sch[0].del).toEqual([]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].res).toEqual([]);
      expect(fetchedItem.sch[0].del).toEqual([]);
    });
  });

  describe('Multi-Schedule Item Updates', () => {
    it('should update item with multiple schedules', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
        { amt: 5000, rep: true, weekly: true, evy: 1, dys: [2] },
      ]);

      expect(item.sch.length).toBe(2);
      const firstScheduleId = item.sch[0].id;
      const secondScheduleId = item.sch[1].id;

      // Update both schedules
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: firstScheduleId,
            amt: 20000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
          },
          {
            id: secondScheduleId,
            amt: 7500,
            rep: true,
            weekly: true,
            evy: 2,
            dys: [2, 4, 6],
          },
        ],
      });

      expect(updatedItem.sch.length).toBe(2);

      // Look up by ID — schedule order is not guaranteed
      const monthlySchedule = updatedItem.sch.find(
        (s) => s.id === firstScheduleId,
      );
      const weeklySchedule = updatedItem.sch.find(
        (s) => s.id === secondScheduleId,
      );
      expect(monthlySchedule).toBeDefined();
      expect(weeklySchedule).toBeDefined();
      expect(monthlySchedule!.amt).toBe(20000);
      expect(monthlySchedule!.dts).toEqual([15]);
      expect(weeklySchedule!.amt).toBe(7500);
      expect(weeklySchedule!.evy).toBe(2);
      expect(weeklySchedule!.dys).toEqual([2, 4, 6]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch.length).toBe(2);
    });

    it('should add a new schedule to existing item', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      const originalScheduleId = item.sch[0].id;

      // Add second schedule (no id = new schedule)
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: originalScheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          },
          { amt: 5000, rep: true, weekly: true, evy: 1, dys: [2, 3, 4, 5, 6] }, // New schedule
        ],
      });

      expect(updatedItem.sch.length).toBe(2);
      expect(updatedItem.sch[1].id).toBeDefined();
      expect(updatedItem.sch[1].amt).toBe(5000);
      expect(updatedItem.sch[1].dys).toEqual([2, 3, 4, 5, 6]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch.length).toBe(2);
    });

    it('should remove a schedule from existing item', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
        { amt: 5000, rep: true, weekly: true, evy: 1, dys: [2] },
      ]);

      expect(item.sch.length).toBe(2);
      const keepScheduleId = item.sch[0].id;

      // Remove second schedule by only including the first
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: keepScheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          },
        ],
      });

      expect(updatedItem.sch.length).toBe(1);
      // Schedule ID should be preserved when updating in place
      expect(updatedItem.sch[0].id).toBe(keepScheduleId);
      expect(updatedItem.sch[0].amt).toBe(10000);
      expect(updatedItem.sch[0].dts).toEqual([1]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch.length).toBe(1);
      expect(fetchedItem.sch[0].id).toBe(keepScheduleId);
      expect(fetchedItem.sch[0].amt).toBe(10000);
    });
  });

  describe('Schedule ID Preservation (Critical)', () => {
    it('should preserve schedule ID when updating amount only', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      const originalId = item.sch[0].id;
      expect(originalId).toBeDefined();

      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: originalId,
            amt: 99999,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          },
        ],
      });

      // Schedule ID MUST be preserved when updating in place
      expect(updatedItem.sch[0].id).toBe(originalId);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].id).toBe(originalId);
      expect(fetchedItem.sch[0].amt).toBe(99999);
    });

    it('should replace all schedules when update omits IDs (explicit replacement semantics)', async () => {
      // When schedules are sent without IDs, the system uses EXPLICIT REPLACEMENT:
      // All existing schedules are deleted, and only the provided schedules are created.
      // This is intentional design - to ADD schedules, include existing ones WITH their IDs.
      // See next test for the correct way to add schedules without losing existing ones.
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      const originalScheduleId = item.sch[0].id;
      expect(originalScheduleId).toBeDefined();

      // Send update with schedule that has NO ID
      const updatedItem = await updateItem(item.id, {
        sch: [{ amt: 20000, rep: true, weekly: false, evy: 1, dts: [15] }], // No id = new schedule
      });

      // EXPLICIT REPLACEMENT: original schedule is deleted, only new one exists
      expect(updatedItem.sch.length).toBe(1);

      // Original schedule should be gone (replaced)
      const originalSchedule = updatedItem.sch.find(
        (s) => s.id === originalScheduleId,
      );
      expect(originalSchedule).toBeUndefined();

      // New schedule should be created with a new ID
      expect(updatedItem.sch[0].id).toBeDefined();
      expect(updatedItem.sch[0].id).not.toBe(originalScheduleId);
      expect(updatedItem.sch[0].amt).toBe(20000);
      expect(updatedItem.sch[0].dts).toEqual([15]);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch.length).toBe(1);
      expect(fetchedItem.sch[0].id).not.toBe(originalScheduleId);
    });

    it('should add new schedule without ID alongside existing schedule with ID', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
      ]);
      const originalScheduleId = item.sch[0].id;

      // Update existing schedule AND add a new one (no ID)
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: originalScheduleId,
            amt: 15000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          }, // Update existing
          { amt: 5000, rep: true, weekly: true, evy: 1, dys: [2, 4, 6] }, // Add new
        ],
      });

      expect(updatedItem.sch.length).toBe(2);

      // Original schedule should be updated in place
      const originalSchedule = updatedItem.sch.find(
        (s) => s.id === originalScheduleId,
      );
      expect(originalSchedule).toBeDefined();
      expect(originalSchedule!.amt).toBe(15000);

      // New schedule should be created
      const newSchedule = updatedItem.sch.find(
        (s) => s.id !== originalScheduleId,
      );
      expect(newSchedule).toBeDefined();
      expect(newSchedule!.amt).toBe(5000);
      expect(newSchedule!.weekly).toBe(true);
    });
  });

  describe('Edge Cases', () => {
    it('should handle last day of month (32) in dts', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [32], // Last day of month
        },
      ]);

      expect(item.sch[0].dts).toEqual([32]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].dts).toEqual([32]);
    });

    it('should handle all days of week in dys', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: true,
          evy: 1,
          dys: [1, 2, 3, 4, 5, 6, 7], // All days
        },
      ]);

      expect(item.sch[0].dys).toEqual([1, 2, 3, 4, 5, 6, 7]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].dys).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('should handle large interval values', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 12, // Annual
          dts: [1],
        },
      ]);

      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: item.sch[0].id,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 24, // Every 2 years
            dts: [1],
          },
        ],
      });

      expect(updatedItem.sch[0].evy).toBe(24);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].evy).toBe(24);
    });

    it('should handle updating item name without affecting schedules', async () => {
      const item = await createItem([
        {
          amt: 12345,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Update only the name
      const updatedItem = await updateItem(item.id, {
        nm: 'Updated Item Name',
      });

      // Schedule should be unchanged
      expect(updatedItem.sch[0].id).toBe(scheduleId);
      expect(updatedItem.sch[0].amt).toBe(12345);
      expect(updatedItem.sch[0].dts).toEqual([15]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.nm).toBe('Updated Item Name');
      expect(fetchedItem.sch[0].amt).toBe(12345);
    });
  });

  describe('Starting Position (startPos)', () => {
    it('should persist startPos field when creating schedule', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          startPos: 5, // Start at position 5
        },
      ]);

      expect(item.sch[0].startPos).toBe(5);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].startPos).toBe(5);
    });

    it('should default startPos to 1 when not provided', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          // No startPos provided
        },
      ]);

      expect(item.sch[0].startPos).toBe(1);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].startPos).toBe(1);
    });

    it('should update startPos when schedule is updated', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          startPos: 1,
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Update startPos
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            startPos: 10, // Change to 10
          },
        ],
      });

      expect(updatedItem.sch[0].startPos).toBe(10);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].startPos).toBe(10);
    });

    it('should preserve startPos when only updating amount', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          startPos: 7,
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Update only amount, include startPos to preserve it
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 20000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            startPos: 7, // Preserve
          },
        ],
      });

      expect(updatedItem.sch[0].startPos).toBe(7);
      expect(updatedItem.sch[0].amt).toBe(20000);
    });
  });

  describe('Clearing res/del on Timing Change', () => {
    it('should clear res array when explicitly sent as empty', async () => {
      // Create item with schedule
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add resolved positions
      const itemWithRes = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            res: [0, 1, 2], // Mark 3 positions as resolved
          },
        ],
      });
      expect(itemWithRes.sch[0].res).toEqual([0, 1, 2]);

      // Now clear res by sending empty array (simulating timing change)
      const clearedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15], // Changed timing (different day)
            res: [], // Explicitly clear
            del: [], // Explicitly clear
          },
        ],
      });

      expect(clearedItem.sch[0].res).toEqual([]);
      expect(clearedItem.sch[0].del).toEqual([]);

      // Verify persistence
      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].res).toEqual([]);
      expect(fetchedItem.sch[0].del).toEqual([]);
    });

    it('should clear del array when explicitly sent as empty', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add deleted positions
      const itemWithDel = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            del: [3, 4, 5],
          },
        ],
      });
      expect(itemWithDel.sch[0].del).toEqual([3, 4, 5]);

      // Now clear del by sending empty array
      const clearedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            res: [],
            del: [], // Explicitly clear
          },
        ],
      });

      expect(clearedItem.sch[0].del).toEqual([]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].del).toEqual([]);
    });

    it('should clear both res and del when timing changes', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: new Date('2025-01-01T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add both res and del
      const itemWithPositions = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            beg: new Date('2025-01-01T12:00:00Z').toISOString(),
            res: [0, 1],
            del: [2, 3],
          },
        ],
      });
      expect(itemWithPositions.sch[0].res?.length).toBe(2);
      expect(itemWithPositions.sch[0].del?.length).toBe(2);

      // Change timing (monthly to weekly) and clear positions
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: true, // Changed from monthly to weekly
            evy: 1,
            dys: [2], // Monday
            beg: new Date('2025-01-06T12:00:00Z').toISOString(), // A Monday
            res: [], // Clear on timing change
            del: [], // Clear on timing change
          },
        ],
      });

      expect(updatedItem.sch[0].res).toEqual([]);
      expect(updatedItem.sch[0].del).toEqual([]);
      expect(updatedItem.sch[0].weekly).toBe(true);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].res).toEqual([]);
      expect(fetchedItem.sch[0].del).toEqual([]);
    });

    it('should preserve res/del when not included in update (no explicit clearing)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add res/del
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            res: [0, 1, 2],
            del: [5, 6],
          },
        ],
      });

      // Update only amount (don't include res/del - they should be preserved)
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 20000, // Only changing amount
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            // Note: res/del not included - backend preserves existing values
          },
        ],
      });

      // res/del should be preserved since we didn't explicitly set them
      expect(updatedItem.sch[0].amt).toBe(20000);
      expect(updatedItem.sch[0].res).toEqual([0, 1, 2]);
      expect(updatedItem.sch[0].del).toEqual([5, 6]);
    });

    it('should update startPos while clearing res/del on timing change', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          startPos: 1,
        },
      ]);
      const scheduleId = item.sch[0].id;

      // Add res/del
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
            startPos: 1,
            res: [0, 1, 2],
            del: [3],
          },
        ],
      });

      // Change timing and update startPos to continue numbering
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15], // Changed timing
            startPos: 5, // New starting position (max of old positions + 1)
            res: [], // Clear
            del: [], // Clear
          },
        ],
      });

      expect(updatedItem.sch[0].startPos).toBe(5);
      expect(updatedItem.sch[0].res).toEqual([]);
      expect(updatedItem.sch[0].del).toEqual([]);
      expect(updatedItem.sch[0].dts).toEqual([15]);

      const fetchedItem = await getItem(item.id);
      expect(fetchedItem.sch[0].startPos).toBe(5);
      expect(fetchedItem.sch[0].res).toEqual([]);
      expect(fetchedItem.sch[0].del).toEqual([]);
    });
  });

  /**
   * SMART CASCADE: Item Event Changes Preservation Tests
   *
   * These tests verify the smart cascade logic that only deletes flow_event_changes
   * when schedule TIMING changes, not for non-timing changes like amount updates.
   *
   * The full cascade delete should trigger when:
   * - Schedule timing changes (rep, weekly, evy, dts, dys, on, beg)
   * - Schedule is deleted
   *
   * An end date added or moved earlier clears only the positions after it
   * (R015; see "End-date truncation" below).
   *
   * The cascade delete should NOT trigger when:
   * - Only amount changes
   * - End date is extended (moved later or removed)
   * - Non-schedule item fields change (name, description, etc.)
   */
  describe('Smart Cascade - Item Event Changes Preservation', () => {
    // Helper to create an item event change directly in DB
    async function createItemEventChange(
      itemId: string,
      scheduleId: string,
      position: number,
      options?: { amount?: number; status?: string },
    ): Promise<string> {
      const [result] = await sql<[{ id: string }]>`
        INSERT INTO flow_event_changes (
          budget_id, flow_id, schedule_id, position, amount, status
        ) VALUES (
          ${budgetId}::uuid, ${itemId}::uuid, ${scheduleId}::uuid,
          ${position}, ${options?.amount ?? 15000}, ${options?.status ?? 'P'}
        )
        RETURNING id
      `;
      return result.id;
    }

    // Helper to check if item_event_change exists
    async function itemEventChangeExists(changeId: string): Promise<boolean> {
      const [result] = await sql<[{ count: string }]>`
        SELECT COUNT(*) as count FROM flow_event_changes WHERE id = ${changeId}::uuid
      `;
      return parseInt(result.count) > 0;
    }

    it('should PRESERVE flow_event_changes when only amount changes', async () => {
      // Create item with schedule
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      // Create flow_event_changes for this schedule
      const changeId1 = await createItemEventChange(item.id, scheduleId, 1, {
        amount: 12000,
      });
      const changeId2 = await createItemEventChange(item.id, scheduleId, 2, {
        status: 'P',
      });

      // Verify changes exist before update
      expect(await itemEventChangeExists(changeId1)).toBe(true);
      expect(await itemEventChangeExists(changeId2)).toBe(true);

      // Update ONLY the amount (no timing change)
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 25000, // Changed amount
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15], // Same timing
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          },
        ],
      });

      // Item event changes should STILL exist
      expect(await itemEventChangeExists(changeId1)).toBe(true);
      expect(await itemEventChangeExists(changeId2)).toBe(true);
    });

    it('should DELETE flow_event_changes when timing changes (dts)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      // Create flow_event_changes
      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Change the timing (different day of month)
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1, 15], // TIMING CHANGED - added day 1
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          },
        ],
      });

      // Item event change should be DELETED
      expect(await itemEventChangeExists(changeId)).toBe(false);
    });

    it('should DELETE flow_event_changes when timing changes (evy)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1, // Monthly
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Change frequency from monthly to quarterly
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 3, // TIMING CHANGED - every 3 months
            dts: [15],
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          },
        ],
      });

      expect(await itemEventChangeExists(changeId)).toBe(false);
    });

    it('should DELETE flow_event_changes when timing changes (monthly to weekly)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false, // Monthly
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Change from monthly to weekly
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: true, // TIMING CHANGED
            evy: 1,
            dys: [2], // Monday
            beg: new Date('2025-01-06T12:00:00Z').toISOString(),
          },
        ],
      });

      expect(await itemEventChangeExists(changeId)).toBe(false);
    });

    it('should DELETE flow_event_changes when start date changes', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Change start date
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date('2025-06-15T12:00:00Z').toISOString(), // TIMING CHANGED
          },
        ],
      });

      expect(await itemEventChangeExists(changeId)).toBe(false);
    });

    it('should PRESERVE flow_event_changes when end date is EXTENDED (moved later)', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          hasEnd: true,
          end: new Date('2025-06-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Extend end date (move later - safe operation)
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
            hasEnd: true,
            end: new Date('2025-12-15T12:00:00Z').toISOString(), // Extended
          },
        ],
      });

      // Changes should be PRESERVED (end date extension is safe)
      expect(await itemEventChangeExists(changeId)).toBe(true);
    });

    it('should PRESERVE flow_event_changes when end date is REMOVED', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          hasEnd: true,
          end: new Date('2025-06-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Remove end date (infinite end - safe operation)
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
            hasEnd: false,
            // No end date
          },
        ],
      });

      // Changes should be PRESERVED
      expect(await itemEventChangeExists(changeId)).toBe(true);
    });

    it('should DELETE only the flow_event_changes after the new end when end date is moved EARLIER', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          hasEnd: true,
          end: new Date('2025-12-15T12:00:00Z').toISOString(),
        },
      ]);
      const scheduleId = item.sch[0].id!;

      // Position 1 = 2025-01-15, 6 = 2025-06-15 (on the new end), 7 = 2025-07-15.
      const earlyChange = await createItemEventChange(item.id, scheduleId, 1);
      const onCutoffChange = await createItemEventChange(
        item.id,
        scheduleId,
        6,
      );
      const lateChange = await createItemEventChange(item.id, scheduleId, 7);

      // Move end date earlier: cuts off positions 7 onward only
      await updateItem(item.id, {
        sch: [
          {
            id: scheduleId,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
            hasEnd: true,
            end: new Date('2025-06-15T12:00:00Z').toISOString(), // Moved EARLIER
          },
        ],
      });

      expect(await itemEventChangeExists(earlyChange)).toBe(true);
      expect(await itemEventChangeExists(onCutoffChange)).toBe(true);
      expect(await itemEventChangeExists(lateChange)).toBe(false);
    });

    it('should DELETE flow_event_changes when schedule is deleted', async () => {
      // Create item with TWO schedules
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
        { amt: 5000, rep: true, weekly: false, evy: 1, dts: [15] },
      ]);
      const schedule1Id = item.sch[0].id!;
      const schedule2Id = item.sch[1].id!;

      // Create changes for both schedules
      const change1 = await createItemEventChange(item.id, schedule1Id, 1);
      const change2 = await createItemEventChange(item.id, schedule2Id, 1);
      expect(await itemEventChangeExists(change1)).toBe(true);
      expect(await itemEventChangeExists(change2)).toBe(true);

      // Delete schedule 2 by omitting it from update
      await updateItem(item.id, {
        sch: [
          {
            id: schedule1Id,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1],
          },
        ],
      });

      // Schedule 1 changes should be PRESERVED (no timing change)
      expect(await itemEventChangeExists(change1)).toBe(true);
      // Schedule 2 changes should be DELETED (schedule was deleted)
      expect(await itemEventChangeExists(change2)).toBe(false);
    });

    it('should only delete changes for schedules with timing changes in multi-schedule item', async () => {
      // Create item with TWO schedules
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: new Date('2025-01-01T12:00:00Z').toISOString(),
        },
        {
          amt: 5000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const schedule1Id = item.sch[0].id!;
      const schedule2Id = item.sch[1].id!;

      // Create changes for both schedules
      const change1 = await createItemEventChange(item.id, schedule1Id, 1);
      const change2 = await createItemEventChange(item.id, schedule2Id, 1);
      expect(await itemEventChangeExists(change1)).toBe(true);
      expect(await itemEventChangeExists(change2)).toBe(true);

      // Update: Change timing on schedule 1 ONLY, amount on schedule 2
      await updateItem(item.id, {
        sch: [
          {
            id: schedule1Id,
            amt: 10000,
            rep: true,
            weekly: false,
            evy: 2, // TIMING CHANGED
            dts: [1],
            beg: new Date('2025-01-01T12:00:00Z').toISOString(),
          },
          {
            id: schedule2Id,
            amt: 7500, // Only amount changed
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15],
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          },
        ],
      });

      // Schedule 1 changes should be DELETED (timing changed)
      expect(await itemEventChangeExists(change1)).toBe(false);
      // Schedule 2 changes should be PRESERVED (only amount changed)
      expect(await itemEventChangeExists(change2)).toBe(true);
    });

    it('should PRESERVE flow_event_changes when updating non-schedule fields', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
        },
      ]);
      const scheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(item.id, scheduleId, 1);
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Update only item name (no schedule changes)
      await updateItem(item.id, {
        nm: 'Updated Item Name Only',
      });

      // Changes should be PRESERVED
      expect(await itemEventChangeExists(changeId)).toBe(true);
    });

    it('should handle new schedules without affecting existing schedule changes', async () => {
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
      ]);
      const originalScheduleId = item.sch[0].id!;

      const changeId = await createItemEventChange(
        item.id,
        originalScheduleId,
        1,
      );
      expect(await itemEventChangeExists(changeId)).toBe(true);

      // Add a NEW schedule without changing the existing one
      const updatedItem = await updateItem(item.id, {
        sch: [
          {
            id: originalScheduleId,
            amt: 10000, // Same
            rep: true,
            weekly: false,
            evy: 1,
            dts: [15], // Same
            beg: new Date('2025-01-15T12:00:00Z').toISOString(),
          },
          {
            // New schedule (no id)
            amt: 5000,
            rep: true,
            weekly: true,
            evy: 1,
            dys: [2],
            beg: new Date('2025-01-06T12:00:00Z').toISOString(), // A Monday
          },
        ],
      });

      expect(updatedItem.sch.length).toBe(2);
      // Original schedule changes should be PRESERVED
      expect(await itemEventChangeExists(changeId)).toBe(true);
    });
  });

  /**
   * CRITICAL: Multi-Schedule Resolve Isolation Tests
   *
   * This test suite was added after a bug where resolving position 1 on schedule A
   * would accidentally affect schedule B's position 1. The root cause was that the
   * getItemEventByIdAndPosition() function matched only on item.id and pos, NOT schId.
   *
   * Fix: All event matching functions now require THREE criteria:
   * - item.id (which item)
   * - pos (which position)
   * - schId (which schedule)
   *
   * These tests ensure that resolving events on one schedule does NOT affect
   * another schedule, even when both schedules have the same position numbers.
   */
  describe('Multi-Schedule Resolve Isolation (CRITICAL)', () => {
    // Helper to resolve an event via the API
    async function resolveEvent(
      itemId: string,
      scheduleId: string,
      position: number,
      amount: number,
      accountId: string,
    ): Promise<{ success: boolean; historyId?: string }> {
      const flowEvent = {
        item: {
          id: itemId,
          act: accountId,
        },
        pos: position,
        schId: scheduleId,
        amt: amount,
        dueOn: new Date().toISOString(),
        header: false,
      };

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/${itemId}/resolve-event`,
        token: testUser.token,
        body: { flowEvent, status: 'R' },
        expectedStatus: 200,
      });
      return response.data as { success: boolean; historyId?: string };
    }

    it('should resolve position 1 on one schedule without affecting same position on other schedule', async () => {
      // Create item with TWO schedules - both will generate position 1
      const item = await createItem([
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1], // Monthly on 1st
          beg: new Date('2025-01-01T12:00:00Z').toISOString(),
        },
        {
          amt: 5000,
          rep: true,
          weekly: true,
          evy: 1,
          dys: [2], // Weekly on Monday
          beg: new Date('2025-01-06T12:00:00Z').toISOString(),
        },
      ]);

      expect(item.sch.length).toBe(2);
      const monthlyScheduleId = item.sch[0].id!;
      const weeklyScheduleId = item.sch[1].id!;
      expect(monthlyScheduleId).not.toBe(weeklyScheduleId);

      // Both schedules should start with empty res arrays
      expect(item.sch[0].res).toEqual([]);
      expect(item.sch[1].res).toEqual([]);

      // Resolve position 1 on the MONTHLY schedule only
      const result = await resolveEvent(
        item.id,
        monthlyScheduleId,
        1, // Position 1
        10000,
        accountId,
      );
      expect(result.success).toBe(true);

      // Fetch the updated item
      const fetchedItem = await getItem(item.id);

      // Monthly schedule (index 0) should have position 1 resolved
      const monthlySchedule = fetchedItem.sch.find(
        (s) => s.id === monthlyScheduleId,
      );
      expect(monthlySchedule).toBeDefined();
      expect(monthlySchedule!.res).toContain(1);

      // CRITICAL: Weekly schedule (index 1) should NOT have position 1 resolved!
      const weeklySchedule = fetchedItem.sch.find(
        (s) => s.id === weeklyScheduleId,
      );
      expect(weeklySchedule).toBeDefined();
      expect(weeklySchedule!.res).toEqual([]);
    });

    it('should handle resolving same position on both schedules independently', async () => {
      const item = await createItem([
        {
          amt: 15000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: new Date('2025-01-15T12:00:00Z').toISOString(),
        },
        {
          amt: 7500,
          rep: true,
          weekly: true,
          evy: 2, // Every 2 weeks
          dys: [4], // Wednesday
          beg: new Date('2025-01-08T12:00:00Z').toISOString(),
        },
      ]);

      const firstScheduleId = item.sch[0].id!;
      const secondScheduleId = item.sch[1].id!;

      // Resolve position 1 on FIRST schedule
      await resolveEvent(item.id, firstScheduleId, 1, 15000, accountId);

      // Verify: Only first schedule has pos 1 resolved
      let fetchedItem = await getItem(item.id);
      expect(
        fetchedItem.sch.find((s) => s.id === firstScheduleId)!.res,
      ).toContain(1);
      expect(
        fetchedItem.sch.find((s) => s.id === secondScheduleId)!.res,
      ).toEqual([]);

      // Now resolve position 1 on SECOND schedule
      await resolveEvent(item.id, secondScheduleId, 1, 7500, accountId);

      // Verify: Both schedules now have pos 1 resolved (independently)
      fetchedItem = await getItem(item.id);
      expect(
        fetchedItem.sch.find((s) => s.id === firstScheduleId)!.res,
      ).toContain(1);
      expect(
        fetchedItem.sch.find((s) => s.id === secondScheduleId)!.res,
      ).toContain(1);
    });

    it('should resolve different positions on different schedules correctly', async () => {
      const item = await createItem([
        {
          amt: 20000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
        },
        {
          amt: 10000,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
        },
      ]);

      const schedule1Id = item.sch[0].id!;
      const schedule2Id = item.sch[1].id!;

      // Resolve position 1 on first schedule
      await resolveEvent(item.id, schedule1Id, 1, 20000, accountId);

      // Resolve position 2 on second schedule (NOT position 1)
      await resolveEvent(item.id, schedule2Id, 2, 10000, accountId);

      // Resolve position 3 on first schedule
      await resolveEvent(item.id, schedule1Id, 3, 20000, accountId);

      const fetchedItem = await getItem(item.id);
      const sch1 = fetchedItem.sch.find((s) => s.id === schedule1Id)!;
      const sch2 = fetchedItem.sch.find((s) => s.id === schedule2Id)!;

      // Schedule 1 should have positions 1 and 3 resolved
      expect(sch1.res).toContain(1);
      expect(sch1.res).toContain(3);
      expect(sch1.res).not.toContain(2);

      // Schedule 2 should only have position 2 resolved
      expect(sch2.res).not.toContain(1);
      expect(sch2.res).toContain(2);
      expect(sch2.res).not.toContain(3);
    });

    it('should isolate resolve operations across three schedules', async () => {
      const item = await createItem([
        { amt: 1000, rep: true, weekly: false, evy: 1, dts: [1] },
        { amt: 2000, rep: true, weekly: false, evy: 1, dts: [10] },
        { amt: 3000, rep: true, weekly: false, evy: 1, dts: [20] },
      ]);

      expect(item.sch.length).toBe(3);
      const [sch1Id, sch2Id, sch3Id] = item.sch.map((s) => s.id!);

      // Resolve position 1 on the MIDDLE schedule only
      await resolveEvent(item.id, sch2Id, 1, 2000, accountId);

      const fetchedItem = await getItem(item.id);

      // Only schedule 2 should have position 1 resolved
      expect(fetchedItem.sch.find((s) => s.id === sch1Id)!.res).toEqual([]);
      expect(fetchedItem.sch.find((s) => s.id === sch2Id)!.res).toContain(1);
      expect(fetchedItem.sch.find((s) => s.id === sch3Id)!.res).toEqual([]);
    });

    it('should not allow resolving without valid schId', async () => {
      const item = await createItem([
        { amt: 10000, rep: true, weekly: false, evy: 1, dts: [1] },
        { amt: 5000, rep: true, weekly: true, evy: 1, dys: [2] },
      ]);

      // Try to resolve with an invalid/non-existent schedule ID
      const invalidItemEvent = {
        item: { id: item.id, act: accountId },
        pos: 1,
        schId: 'non-existent-schedule-id',
        amt: 10000,
        dueOn: new Date().toISOString(),
        header: false,
      };

      const response = await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/${item.id}/resolve-event`,
        token: testUser.token,
        body: { flowEvent: invalidItemEvent, status: 'R' },
      });

      // Should fail validation - 'non-existent-schedule-id' is not a valid UUID
      // Returns 400 (Bad Request) due to Zod schema validation
      expect(response.status).toBe(400);
    });
  });

  /**
   * R015 (D-126): adding an end date, or moving one earlier, clears only the
   * records on positions the new end excludes. The bug report: monthly on the
   * 28th from 2026-09-28, end 2027-05-28 added, so position 9 (2027-05-28) is
   * the last kept occurrence and 10 onward are excluded.
   */
  describe('End-date truncation (R015)', () => {
    const BEG = '2026-09-28T12:00:00.000Z';
    const END = '2027-05-28T12:00:00.000Z';
    let run = 0;

    const monthly28 = (extra: Partial<Schedule> = {}): Schedule => ({
      amt: 10000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [28],
      beg: BEG,
      startPos: 1,
      ...extra,
    });

    interface Fixture {
      item: Item;
      scheduleId: string;
      hashes: { h9: string; h11: string; unrelated: string };
      receipts: { r9: string; r11: string };
      balanceBefore: number;
      historyCountBefore: number;
      archivedTxCountBefore: number;
    }

    async function addChange(
      itemId: string,
      scheduleId: string,
      position: number,
    ): Promise<void> {
      await sql`
        INSERT INTO flow_event_changes (budget_id, flow_id, schedule_id, position, amount, status)
        VALUES (${budgetId}::uuid, ${itemId}::uuid, ${scheduleId}::uuid, ${position}, 12000, 'P')
      `;
    }

    async function addTransaction(
      itemId: string,
      scheduleId: string,
      position: number,
      hash: string,
    ): Promise<void> {
      await sql`
        INSERT INTO transactions (budget_id, flow_id, schedule_id, position, amount, date, description, hash, source)
        VALUES (${budgetId}::uuid, ${itemId}::uuid, ${scheduleId}::uuid, ${position}, -4500, '2026-09-20', 'Card payment', ${hash}, 'bank-reconciled')
      `;
      await sql`
        INSERT INTO transaction_hashes (flow_id, hash, processed_date)
        VALUES (${itemId}::uuid, ${hash}, '2026-09-20')
      `;
    }

    async function addReceipt(
      scheduleId: string,
      position: number,
    ): Promise<string> {
      const [row] = await sql<[{ id: string }]>`
        INSERT INTO receipts (budget_id, receipt_date, merchant_raw, merchant_normalized, subtotal_amount, total_amount, schedule_id, "position", attach_mode)
        VALUES (${budgetId}::uuid, '2026-09-20', 'Corner Store', 'CORNER STORE', 4500, 4500, ${scheduleId}::uuid, ${position}, 'A')
        RETURNING id
      `;
      return row.id;
    }

    async function resolve(itemId: string, scheduleId: string, pos: number) {
      await apiCall({
        method: 'POST',
        path: `/api/budgets/${budgetId}/flows/${itemId}/resolve-event`,
        token: testUser.token,
        body: {
          flowEvent: {
            item: { id: itemId, act: accountId },
            pos,
            schId: scheduleId,
            amt: -10000,
            dueOn: BEG,
            header: false,
          },
          status: 'R',
        },
        expectedStatus: 200,
      });
    }

    async function balance(): Promise<number> {
      const [row] = await sql<[{ balance: number }]>`
        SELECT balance FROM accounts WHERE id = ${accountId}::uuid
      `;
      return Number(row.balance);
    }

    async function count(query: Promise<Array<{ n: string }>>) {
      const [row] = await query;
      return Number(row.n);
    }

    /** res {1,10}, del {11}; changes at 1 (archived), 9 and 11 with
     * transactions; receipts at 9 and 11; hashes; history; a known balance. */
    async function buildFixture(): Promise<Fixture> {
      run += 1;
      const item = await createItem([monthly28()]);
      const scheduleId = item.sch[0].id!;
      // transaction hashes are 16 hex chars (truncated SHA-256)
      const hex16 = () => randomBytes(8).toString('hex');
      const hashes = { h9: hex16(), h11: hex16(), unrelated: hex16() };

      // Position 1: a customization with a transaction, then resolved, so the
      // change and its transaction are archived into history.
      await addChange(item.id, scheduleId, 1);
      await resolve(item.id, scheduleId, 1);
      // Position 10: resolved (history row, no customization).
      await resolve(item.id, scheduleId, 10);
      // Positions 9 and 11: active customizations with transactions + hashes.
      await addChange(item.id, scheduleId, 9);
      await addTransaction(item.id, scheduleId, 9, hashes.h9);
      await addChange(item.id, scheduleId, 11);
      await addTransaction(item.id, scheduleId, 11, hashes.h11);
      // A hash on the flow that no excluded transaction carries.
      await sql`
        INSERT INTO transaction_hashes (flow_id, hash, processed_date)
        VALUES (${item.id}::uuid, ${hashes.unrelated}, '2026-09-01')
      `;
      const receipts = {
        r9: await addReceipt(scheduleId, 9),
        r11: await addReceipt(scheduleId, 11),
      };
      // Position 11 deleted: an unchanged-timing save syncs the arrays.
      await updateItem(item.id, {
        sch: [{ ...monthly28(), id: scheduleId, res: [1, 10], del: [11] }],
      });

      return {
        item,
        scheduleId,
        hashes,
        receipts,
        balanceBefore: await balance(),
        historyCountBefore: await count(
          sql`SELECT COUNT(*) AS n FROM history WHERE flow_id = ${item.id}::uuid`,
        ),
        archivedTxCountBefore: await count(
          sql`SELECT COUNT(*) AS n FROM transactions WHERE flow_id = ${item.id}::uuid AND in_history = true`,
        ),
      };
    }

    async function changePositions(itemId: string): Promise<number[]> {
      const rows = await sql<Array<{ position: number }>>`
        SELECT position FROM flow_event_changes WHERE flow_id = ${itemId}::uuid ORDER BY position
      `;
      return rows.map((r) => r.position);
    }

    async function activeTxPositions(itemId: string): Promise<number[]> {
      const rows = await sql<Array<{ position: number }>>`
        SELECT position FROM transactions
        WHERE flow_id = ${itemId}::uuid AND in_history = false ORDER BY position
      `;
      return rows.map((r) => r.position);
    }

    async function hashExists(itemId: string, hash: string) {
      return (
        (await count(
          sql`SELECT COUNT(*) AS n FROM transaction_hashes WHERE flow_id = ${itemId}::uuid AND hash = ${hash}`,
        )) === 1
      );
    }

    async function receiptPosition(id: string): Promise<number | null> {
      const [row] = await sql<[{ position: number | null }]>`
        SELECT "position" FROM receipts WHERE id = ${id}::uuid
      `;
      return row.position;
    }

    async function expectTruncatedAtNine(f: Fixture) {
      const fetched = await getItem(f.item.id);
      expect(fetched.sch[0].res).toEqual([1]);
      expect(fetched.sch[0].del).toEqual([]);
      // Position 1's archived change and position 9's change survive; 11's goes.
      expect(await changePositions(f.item.id)).toEqual([1, 9]);
      expect(await activeTxPositions(f.item.id)).toEqual([9]);
      expect(await hashExists(f.item.id, f.hashes.h9)).toBe(true);
      expect(await hashExists(f.item.id, f.hashes.h11)).toBe(false);
      expect(await hashExists(f.item.id, f.hashes.unrelated)).toBe(true);
      expect(await receiptPosition(f.receipts.r9)).toBe(9);
      expect(await receiptPosition(f.receipts.r11)).toBeNull();
      // History, archived transactions and the balance are untouched (L2).
      expect(
        await count(
          sql`SELECT COUNT(*) AS n FROM history WHERE flow_id = ${f.item.id}::uuid`,
        ),
      ).toBe(f.historyCountBefore);
      expect(
        await count(
          sql`SELECT COUNT(*) AS n FROM transactions WHERE flow_id = ${f.item.id}::uuid AND in_history = true`,
        ),
      ).toBe(f.archivedTxCountBefore);
      expect(await balance()).toBe(f.balanceBefore);
    }

    afterAll(async () => {
      await sql`DELETE FROM receipts WHERE budget_id = ${budgetId}::uuid`;
    });

    it('the fixture holds what the scenario needs', async () => {
      const f = await buildFixture();
      const fetched = await getItem(f.item.id);
      expect(fetched.sch[0].res).toEqual([1, 10]);
      expect(fetched.sch[0].del).toEqual([11]);
      expect(await changePositions(f.item.id)).toEqual([1, 9, 11]);
      expect(await activeTxPositions(f.item.id)).toEqual([9, 11]);
      expect(f.historyCountBefore).toBe(2);
    });

    it('adding the end keeps position 9 and clears only 10 and 11', async () => {
      const f = await buildFixture();
      await updateItem(f.item.id, {
        sch: [
          {
            ...monthly28(),
            id: f.scheduleId,
            hasEnd: true,
            end: END,
            res: [1], // what the new client sends (keptRes)
            del: [],
          },
        ],
      });
      await expectTruncatedAtNine(f);
    });

    it('an old client that sends res: [] cannot widen the clear', async () => {
      const f = await buildFixture();
      await updateItem(f.item.id, {
        sch: [
          {
            ...monthly28(),
            id: f.scheduleId,
            hasEnd: true,
            end: END,
            res: [],
            del: [],
          },
        ],
      });
      await expectTruncatedAtNine(f);
    });

    it('a dts change still resets the schedule fully', async () => {
      const f = await buildFixture();
      await updateItem(f.item.id, {
        sch: [{ ...monthly28(), id: f.scheduleId, dts: [1], res: [], del: [] }],
      });
      const fetched = await getItem(f.item.id);
      expect(fetched.sch[0].res).toEqual([]);
      expect(fetched.sch[0].del).toEqual([]);
      expect(await changePositions(f.item.id)).toEqual([]);
      expect(await activeTxPositions(f.item.id)).toEqual([]);
      expect(await receiptPosition(f.receipts.r9)).toBeNull();
      expect(await balance()).toBe(f.balanceBefore);
    });

    it("publishes exactly the removed ids, and the analyzer's counts equal the rows removed", async () => {
      const f = await buildFixture();

      // What the client sees before saving: the active customizations with
      // their active transactions, and the schedule's res/del.
      const activeChanges = await sql<Array<{ id: string; position: number }>>`
        SELECT id, position FROM flow_event_changes
        WHERE flow_id = ${f.item.id}::uuid AND in_history = false
      `;
      const txRows = await sql<Array<{ position: number; amount: number }>>`
        SELECT position, amount FROM transactions
        WHERE flow_id = ${f.item.id}::uuid AND in_history = false
      `;
      const changes: FlowEventChange[] = activeChanges.map((c) => ({
        id: c.id,
        budgetId,
        itemId: f.item.id,
        schId: f.scheduleId,
        pos: c.position,
        upd: new Date().toISOString(),
        txs: txRows
          .filter((t) => t.position === c.position)
          .map((t, i) => ({
            id: `${c.id}-${i}`,
            amount: Number(t.amount),
            date: new Date('2026-09-20T12:00:00.000Z'),
            description: 'Card payment',
          })),
      }));
      const timing = {
        rep: true,
        weekly: false,
        evy: 1,
        dts: [28],
        beg: new Date(BEG),
        startPos: 1,
      };
      const impact = analyzeScheduleChange(
        { ...timing, id: f.scheduleId },
        { ...timing, end: new Date(END) },
        { changes, res: [1, 10], del: [11] },
      );

      const positionRows = async () =>
        (await count(
          sql`SELECT COUNT(*) AS n FROM schedule_resolved_positions WHERE schedule_id = ${f.scheduleId}::uuid`,
        )) +
        (await count(
          sql`SELECT COUNT(*) AS n FROM schedule_deleted_positions WHERE schedule_id = ${f.scheduleId}::uuid`,
        ));
      const positionsBefore = await positionRows();
      const activeTxBefore = (await activeTxPositions(f.item.id)).length;

      // DB-direct, so the post-commit publish is observable here.
      const published: Array<{
        eventType: string;
        affectedEntities?: { flowEvents?: string[] };
      }> = [];
      const publishSpy = spyOn(redisService, 'publish').mockImplementation(
        async (_channel, event) => {
          published.push(event as (typeof published)[number]);
        },
      );
      try {
        const [pgUser] = await sql<[{ id: string }]>`
          SELECT id FROM users WHERE firebase_uid = ${testUser.uid}
        `;
        const repo = createFlowRepository({
          firebaseUid: testUser.uid,
          correlationId: `r015-${run}`,
        });
        await repo.update(pgUser.id, f.item.id, {
          sch: [
            {
              ...monthly28(),
              id: f.scheduleId,
              beg: new Date(BEG),
              hasEnd: true,
              end: new Date(END),
              res: [],
              del: [],
            },
          ],
        } as Parameters<typeof repo.update>[2]);
      } finally {
        publishSpy.mockRestore();
      }

      const removedChangeId = activeChanges.find((c) => c.position === 11)!.id;
      const composite = published.find((e) => e.eventType === 'composite');
      expect(composite?.affectedEntities?.flowEvents).toEqual([
        removedChangeId,
      ]);

      // The warning's numbers are the rows the server removed.
      expect(impact.timing).toMatchObject({
        kind: 'truncate',
        lastKeptPosition: 9,
      });
      expect(impact.affectedChanges.map((c) => c.id)).toEqual([
        removedChangeId,
      ]);
      expect(activeTxBefore - (await activeTxPositions(f.item.id)).length).toBe(
        impact.transactionCount,
      );
      expect(positionsBefore - (await positionRows())).toBe(
        impact.affectedRes.length + impact.affectedDel.length,
      );
      expect(impact.transactionTotal).toBe(4500);
    });
  });
});
