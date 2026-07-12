/**
 * History Retention Integration Tests
 * Tests history retention (5 years for all users)
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';

describe('History Retention', () => {
  let testUserId: string;
  let testBudgetId: string;
  let testCategoryId: string;
  let testAccountId: string;
  let testItemIds: string[] = [];

  beforeAll(async () => {
    // Create test user
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'test@example.com')
    `;

    // Create test budget
    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Test Budget', 'USD')
    `;

    // Create budget access (owner)
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'test@example.com', 'owner', NOW())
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

    // Create enough test items for all tests (max 1500 needed)
    for (let i = 0; i < 1600; i++) {
      const itemId = randomUUID();
      testItemIds.push(itemId);
      await sql`
        INSERT INTO flows (id, budget_id, account_id, category_id, name, sort_order)
        VALUES (${itemId}, ${testBudgetId}, ${testAccountId}, ${testCategoryId}, ${'Test Item ' + i}, ${i})
      `;
    }
  });

  afterAll(async () => {
    // Cleanup
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM categories WHERE id = ${testCategoryId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM subscriptions WHERE user_id = ${testUserId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('Free user: should keep 5 years + current year (same as premium)', async () => {
    // Ensure user is free (no subscription)
    await sql`DELETE FROM subscriptions WHERE user_id = ${testUserId}`;

    const currentYear = new Date().getFullYear();
    const retentionCutoff = new Date(currentYear - 5, 0, 1); // Jan 1, 5 years ago

    // Insert records: some within retention, some outside
    const insertPromises = [];

    // 10 records older than retention period (should be deleted)
    for (let i = 0; i < 10; i++) {
      const oldDate = new Date(currentYear - 6, 0, 1 + i); // 6 years ago
      const recordName = `Old Record ${i}`;
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, flow_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${testItemIds[i]}, ${i}, 'R', ${oldDate},
          ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category', ${oldDate}
        )
      `);
    }

    // 20 records within retention period (should be kept)
    for (let i = 0; i < 20; i++) {
      const recentDate = new Date(currentYear - 2, i % 12, 1); // 2 years ago
      const recordName = `Recent Record ${i}`;
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, flow_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${testItemIds[10 + i]}, ${100 + i}, 'R', ${recentDate},
          ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category', ${recentDate}
        )
      `);
    }

    await Promise.all(insertPromises);

    // Trigger retention by inserting one more record
    await sql`
      INSERT INTO history (
        budget_id, flow_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${testItemIds[30]}, 1000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Check that old records were deleted
    const [oldRecordCount] = await sql`
      SELECT COUNT(*)::INTEGER as count
      FROM history
      WHERE budget_id = ${testBudgetId}
        AND created_at < ${retentionCutoff}
    `;
    expect(oldRecordCount.count).toBe(0);

    // Check that recent records are still there (20 + 1 trigger record)
    const [recentRecordCount] = await sql`
      SELECT COUNT(*)::INTEGER as count
      FROM history
      WHERE budget_id = ${testBudgetId}
        AND created_at >= ${retentionCutoff}
    `;
    expect(recentRecordCount.count).toBe(21);
  });

  test('Premium user: should keep 5 years + current year', async () => {
    // Clean up previous test data
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;

    // Make user premium
    await sql`
      INSERT INTO subscriptions (user_id, tier, status)
      VALUES (${testUserId}, 'premium', 'active')
      ON CONFLICT (user_id) DO UPDATE SET
        tier = 'premium',
        status = 'active'
    `;

    const currentYear = new Date().getFullYear();
    const retentionCutoff = new Date(currentYear - 5, 0, 1); // Jan 1, 5 years ago

    // Insert records: some within retention, some outside
    const insertPromises = [];

    // 10 records older than retention period (should be deleted)
    for (let i = 0; i < 10; i++) {
      const oldDate = new Date(currentYear - 6, 0, 1 + i); // 6 years ago
      const recordName = `Old Record ${i}`;
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, flow_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${testItemIds[i]}, ${i}, 'R', ${oldDate},
          ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category', ${oldDate}
        )
      `);
    }

    // 20 records within retention period (should be kept)
    for (let i = 0; i < 20; i++) {
      const recentDate = new Date(currentYear - 2, i % 12, 1); // 2 years ago
      const recordName = `Recent Record ${i}`;
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, flow_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${testItemIds[10 + i]}, ${100 + i}, 'R', ${recentDate},
          ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category', ${recentDate}
        )
      `);
    }

    await Promise.all(insertPromises);

    // Trigger retention by inserting one more record
    await sql`
      INSERT INTO history (
        budget_id, flow_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${testItemIds[30]}, 1000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Check that old records were deleted
    const [oldRecordCount] = await sql`
      SELECT COUNT(*)::INTEGER as count
      FROM history
      WHERE budget_id = ${testBudgetId}
        AND created_at < ${retentionCutoff}
    `;
    expect(oldRecordCount.count).toBe(0);

    // Check that recent records are still there (20 + 1 trigger record)
    const [recentRecordCount] = await sql`
      SELECT COUNT(*)::INTEGER as count
      FROM history
      WHERE budget_id = ${testBudgetId}
        AND created_at >= ${retentionCutoff}
    `;
    expect(recentRecordCount.count).toBe(21);
  });

  test('All users: no arbitrary limit on record count (only time-based)', async () => {
    // Clean up
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;

    // User can be free or premium - doesn't matter
    await sql`DELETE FROM subscriptions WHERE user_id = ${testUserId}`;

    // Insert 1500 records in batches within a single transaction to avoid lock exhaustion
    await sql.begin(async (tx) => {
      const BATCH_SIZE = 100;
      for (let batch = 0; batch < 1500; batch += BATCH_SIZE) {
        const batchPromises = [];
        for (let i = batch; i < Math.min(batch + BATCH_SIZE, 1500); i++) {
          const recordDate = new Date();
          recordDate.setDate(recordDate.getDate() - i);
          const recordName = `Record ${i}`;
          batchPromises.push(tx`
            INSERT INTO history (
              budget_id, flow_id, position, status, due_date,
              name, amount, category_id, category_type, category_name, created_at
            ) VALUES (
              ${testBudgetId}, ${testItemIds[i]}, ${i}, 'R',
              ${recordDate},
              ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category',
              ${recordDate}
            )
          `);
        }
        await Promise.all(batchPromises);
      }
    });

    // Trigger retention check
    await sql`
      INSERT INTO history (
        budget_id, flow_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${testItemIds[1500]}, 2000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Should keep all 1501 records (no arbitrary count limit)
    const [result] = await sql`
      SELECT COUNT(*)::INTEGER as count FROM history WHERE budget_id = ${testBudgetId}
    `;
    expect(result.count).toBe(1501);
  });

  test('Manual premium override: same retention as all users (5 years)', async () => {
    // Clean up
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;

    // Set manual premium override (shouldn't affect history retention)
    await sql`
      UPDATE users
      SET manual_premium_override = true
      WHERE id = ${testUserId}
    `;

    // Insert 1200 recent records in batches within a single transaction
    await sql.begin(async (tx) => {
      const BATCH_SIZE = 100;
      for (let batch = 0; batch < 1200; batch += BATCH_SIZE) {
        const batchPromises = [];
        for (let i = batch; i < Math.min(batch + BATCH_SIZE, 1200); i++) {
          const recordDate = new Date();
          recordDate.setDate(recordDate.getDate() - i);
          const recordName = `Override Record ${i}`;
          batchPromises.push(tx`
            INSERT INTO history (
              budget_id, flow_id, position, status, due_date,
              name, amount, category_id, category_type, category_name, created_at
            ) VALUES (
              ${testBudgetId}, ${testItemIds[i]}, ${i}, 'R',
              ${recordDate},
              ${recordName}, 100.00, ${testCategoryId}, 'E', 'Test Category',
              ${recordDate}
            )
          `);
        }
        await Promise.all(batchPromises);
      }
    });

    // Trigger retention
    await sql`
      INSERT INTO history (
        budget_id, flow_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${testItemIds[1200]}, 5000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Should keep all records (same as any user)
    const [result] = await sql`
      SELECT COUNT(*)::INTEGER as count FROM history WHERE budget_id = ${testBudgetId}
    `;
    expect(result.count).toBe(1201);

    // Clean up manual override
    await sql`
      UPDATE users
      SET manual_premium_override = false
      WHERE id = ${testUserId}
    `;
  });
});
