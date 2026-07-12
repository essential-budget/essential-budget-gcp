/**
 * History findById Integration Tests
 *
 * Tests that the findById method returns all fields required for undo validation.
 * This is critical because the HistoryViewModal relies on these fields to determine
 * if the undo button should be shown.
 *
 * Required fields for undo:
 * - schHash: Schedule hash for validating schedule hasn't changed
 * - schId: Schedule ID for looking up current schedule
 * - flowId: Item ID for validating item still exists
 * - catId: Category ID for validating category still exists
 * - actId: Account ID for validating account still exists (optional)
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { HistoryRepository } from '../src/repositories/history.repository';
import { FlowEventStatus } from '@my-eb-app/shared';
import { randomUUID } from 'crypto';
import { createHash } from 'crypto';

describe('History findById - Undo Fields', () => {
  let testUserId: string;
  let testBudgetId: string;
  let testCategoryId: string;
  let testAccountId: string;
  let testItemId: string;
  let testScheduleId: string;
  let testHistoryId: string;
  let testScheduleHash: string;
  let historyRepo: HistoryRepository;

  beforeAll(async () => {
    historyRepo = new HistoryRepository({});

    // Create test user
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'findbyid-test@example.com')
    `;

    // Create test budget
    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'FindById Test Budget', 'USD')
    `;

    // Create budget access (owner)
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'findbyid-test@example.com', 'owner', NOW())
    `;

    // Create test account
    testAccountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${testAccountId}, ${testBudgetId}, 'Test Account', 0, 0)
    `;

    // Create test category
    testCategoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${testCategoryId}, ${testBudgetId}, 'Test Category', 'E', 0)
    `;

    // Create test item
    testItemId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, sort_order)
      VALUES (${testItemId}, ${testBudgetId}, ${testAccountId}, ${testCategoryId}, 'Test Item', 0)
    `;

    // Create test schedule
    testScheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${testScheduleId}, ${testItemId}, 10000, true, false, 1)
    `;

    // Use a fixed test hash - the actual hash generation is tested elsewhere
    // What matters here is that findById returns the hash that was stored
    testScheduleHash = createHash('sha256')
      .update('test-schedule-hash-input')
      .digest('hex');

    // Create test history entry with schedule_hash
    testHistoryId = randomUUID();
    await sql`
      INSERT INTO history (
        id, budget_id, flow_id, schedule_id, position, status,
        due_date, name, amount, category_id, category_type, category_name,
        account_id, account_name, schedule_hash, created_at
      ) VALUES (
        ${testHistoryId}, ${testBudgetId}, ${testItemId}, ${testScheduleId}, 1, 'R',
        ${new Date()}, 'Test History Entry', 100.00, ${testCategoryId}, 'E', 'Test Category',
        ${testAccountId}, 'Test Account', ${testScheduleHash}, NOW()
      )
    `;
  });

  afterAll(async () => {
    // Cleanup in reverse order of creation
    await sql`DELETE FROM history WHERE id = ${testHistoryId}`;
    await sql`DELETE FROM schedules WHERE id = ${testScheduleId}`;
    await sql`DELETE FROM flows WHERE id = ${testItemId}`;
    await sql`DELETE FROM accounts WHERE id = ${testAccountId}`;
    await sql`DELETE FROM categories WHERE id = ${testCategoryId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('findById returns schHash field', async () => {
    const historyItem = await historyRepo.findById(
      testUserId,
      testBudgetId,
      testHistoryId,
    );

    expect(historyItem).not.toBeNull();
    expect(historyItem?.schHash).toBeDefined();
    expect(historyItem?.schHash).toBe(testScheduleHash);
  });

  test('findById returns schId field', async () => {
    const historyItem = await historyRepo.findById(
      testUserId,
      testBudgetId,
      testHistoryId,
    );

    expect(historyItem).not.toBeNull();
    expect(historyItem?.schId).toBeDefined();
    expect(historyItem?.schId).toBe(testScheduleId);
  });

  test('findById returns all undo-required entity IDs', async () => {
    const historyItem = await historyRepo.findById(
      testUserId,
      testBudgetId,
      testHistoryId,
    );

    expect(historyItem).not.toBeNull();
    // Item ID - required to check item still exists
    expect(historyItem?.flowId).toBe(testItemId);
    // Category ID - required to check category still exists
    expect(historyItem?.catId).toBe(testCategoryId);
    // Account ID - required to check account still exists
    expect(historyItem?.actId).toBe(testAccountId);
  });

  test('findById returns complete history item with all display fields', async () => {
    const historyItem = await historyRepo.findById(
      testUserId,
      testBudgetId,
      testHistoryId,
    );

    expect(historyItem).not.toBeNull();
    // Core fields
    expect(historyItem?.id).toBe(testHistoryId);
    expect(historyItem?.sts).toBe(FlowEventStatus.Resolved);
    expect(historyItem?.nm).toBe('Test History Entry');
    expect(historyItem?.amt).toBe(100);
    expect(historyItem?.pos).toBe(1);
    // Date fields
    expect(historyItem?.dt).toBeInstanceOf(Date);
    expect(historyItem?.due).toBeInstanceOf(Date);
    // Denormalized names for display
    expect(historyItem?.catNm).toBe('Test Category');
    expect(historyItem?.actNm).toBe('Test Account');
  });

  test('findById returns null for non-existent history ID', async () => {
    const historyItem = await historyRepo.findById(
      testUserId,
      testBudgetId,
      '00000000-0000-0000-0000-000000000000',
    );

    expect(historyItem).toBeNull();
  });

  test('findById returns null for unauthorized user', async () => {
    // Create another user without access
    const unauthorizedUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${unauthorizedUserId}, ${`firebase_${unauthorizedUserId}`}, 'unauthorized@example.com')
    `;

    try {
      const historyItem = await historyRepo.findById(
        unauthorizedUserId,
        testBudgetId,
        testHistoryId,
      );

      expect(historyItem).toBeNull();
    } finally {
      await sql`DELETE FROM users WHERE id = ${unauthorizedUserId}`;
    }
  });

  test('getResolvedForDateRange also returns schHash and schId (chart query)', async () => {
    // This tests that the chart query (which was the original bug) also returns undo fields
    const today = new Date();
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const endDate = new Date(today.getFullYear(), today.getMonth() + 1, 1);

    const historyItems = await historyRepo.getResolvedForDateRange(
      testUserId,
      testBudgetId,
      startDate,
      endDate,
    );

    // Find our test history item
    const testItem = historyItems.find((h) => h.id === testHistoryId);

    expect(testItem).toBeDefined();
    expect(testItem?.schHash).toBe(testScheduleHash);
    expect(testItem?.schId).toBe(testScheduleId);
  });
});
