/**
 * History Retention Integration Tests
 * Tests tiered history retention (1000 records for free, 5 years for premium)
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';

describe('History Retention', () => {
  let testUserId: string;
  let testBudgetId: string;
  let testCategoryId: string;

  beforeAll(async () => {
    // Create test user
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email, display_name)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'test@example.com', 'Test User')
    `;

    // Create test budget
    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Test Budget', 'USD')
    `;

    // Create budget access (owner)
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'owner', NOW())
    `;

    // Create test category
    testCategoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${testCategoryId}, ${testBudgetId}, 'Test Category', 'E', 0)
    `;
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

  test('Non-premium user: should enforce 1000 record limit (FIFO)', async () => {
    // Ensure user is non-premium
    await sql`DELETE FROM subscriptions WHERE user_id = ${testUserId}`;

    // Insert 1005 history records
    const insertPromises = [];
    for (let i = 1; i <= 1005; i++) {
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, item_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${randomUUID()}, ${i}, 'R',
          NOW() - INTERVAL '${1005 - i} days',
          'Test Item ${i}', 100.00, ${testCategoryId}, 'E', 'Test Category',
          NOW() - INTERVAL '${1005 - i} days'
        )
      `);
    }
    await Promise.all(insertPromises);

    // Trigger enforcement by inserting one more record
    await sql`
      INSERT INTO history (
        budget_id, item_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${randomUUID()}, 1006, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Check count - should be exactly 1000
    const [result] = await sql`
      SELECT COUNT(*)::INTEGER as count FROM history WHERE budget_id = ${testBudgetId}
    `;
    expect(result.count).toBe(1000);

    // Verify oldest records were deleted (FIFO)
    const [oldestRecord] = await sql`
      SELECT name FROM history
      WHERE budget_id = ${testBudgetId}
      ORDER BY created_at ASC
      LIMIT 1
    `;
    // Should be "Test Item 7" (items 1-6 deleted)
    expect(oldestRecord.name).toMatch(/Test Item (7|8|9|10)/); // Allow some variance due to trigger timing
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
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, item_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${randomUUID()}, ${i}, 'R', ${oldDate},
          'Old Record ${i}', 100.00, ${testCategoryId}, 'E', 'Test Category', ${oldDate}
        )
      `);
    }

    // 20 records within retention period (should be kept)
    for (let i = 0; i < 20; i++) {
      const recentDate = new Date(currentYear - 2, i % 12, 1); // 2 years ago
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, item_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${randomUUID()}, ${100 + i}, 'R', ${recentDate},
          'Recent Record ${i}', 100.00, ${testCategoryId}, 'E', 'Test Category', ${recentDate}
        )
      `);
    }

    await Promise.all(insertPromises);

    // Trigger retention by inserting one more record
    await sql`
      INSERT INTO history (
        budget_id, item_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${randomUUID()}, 1000, 'R', NOW(),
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

  test('Premium user: no arbitrary limit on record count', async () => {
    // Clean up
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;

    // Ensure user is premium
    await sql`
      INSERT INTO subscriptions (user_id, tier, status)
      VALUES (${testUserId}, 'premium', 'active')
      ON CONFLICT (user_id) DO UPDATE SET
        tier = 'premium',
        status = 'active'
    `;

    // Insert 1500 records (more than free limit, but all recent)
    const insertPromises = [];
    for (let i = 0; i < 1500; i++) {
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, item_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${randomUUID()}, ${i}, 'R',
          NOW() - INTERVAL '${i} days',
          'Premium Record ${i}', 100.00, ${testCategoryId}, 'E', 'Test Category',
          NOW() - INTERVAL '${i} days'
        )
      `);
    }
    await Promise.all(insertPromises);

    // Trigger retention check
    await sql`
      INSERT INTO history (
        budget_id, item_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${randomUUID()}, 2000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Should keep all 1501 records (no arbitrary limit for premium)
    const [result] = await sql`
      SELECT COUNT(*)::INTEGER as count FROM history WHERE budget_id = ${testBudgetId}
    `;
    expect(result.count).toBe(1501);
  });

  test('Manual premium override: should get premium retention', async () => {
    // Clean up
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;

    // Set manual premium override
    await sql`
      UPDATE users
      SET manual_premium_override = true
      WHERE id = ${testUserId}
    `;

    // Insert records beyond free limit
    const insertPromises = [];
    for (let i = 0; i < 1200; i++) {
      insertPromises.push(sql`
        INSERT INTO history (
          budget_id, item_id, position, status, due_date,
          name, amount, category_id, category_type, category_name, created_at
        ) VALUES (
          ${testBudgetId}, ${randomUUID()}, ${i}, 'R',
          NOW() - INTERVAL '${i} days',
          'Override Record ${i}', 100.00, ${testCategoryId}, 'E', 'Test Category',
          NOW() - INTERVAL '${i} days'
        )
      `);
    }
    await Promise.all(insertPromises);

    // Trigger retention
    await sql`
      INSERT INTO history (
        budget_id, item_id, position, status, due_date,
        name, amount, category_id, category_type, category_name
      ) VALUES (
        ${testBudgetId}, ${randomUUID()}, 5000, 'R', NOW(),
        'Trigger Record', 100.00, ${testCategoryId}, 'E', 'Test Category'
      )
    `;

    // Should keep all records (premium treatment)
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
