/**
 * P1.1 — bulkInsert ON CONFLICT idempotency.
 *
 * The hash-based dedup at AtomicOperations.findExistingHashes only catches
 * re-submissions where the same Plaid transaction_id appears with the same
 * hash. If Plaid surfaces the same logical transaction with new metadata
 * (different transaction_id → different hash), the hash check passes but the
 * transactions_active unique key on
 * (budget_id, item_id, position, date, amount, in_history, description)
 * would have crashed the entire bulk-resolve transaction.
 *
 * After P1.1, the INSERT carries ON CONFLICT DO NOTHING + RETURNING, so the
 * row is silently skipped and reported as "0 added" rather than throwing.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { atomicOperations } from '../src/services/AtomicOperations';
import { DateUtils } from '@my-eb-app/shared';

describe('P1.1 — bulk-resolve idempotency on the unique constraint', () => {
  let testUserId: string;
  let testBudgetId: string;
  let testAccountId: string;
  let testCategoryId: string;
  let testItemId: string;
  let testScheduleId: string;

  beforeAll(async () => {
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'idempotency-test@example.com')
    `;

    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Idempotency Test Budget', 'USD')
    `;

    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'idempotency-test@example.com', 'owner', NOW())
    `;

    testAccountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${testAccountId}, ${testBudgetId}, 'Checking', 100000, 0)
    `;

    testCategoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${testCategoryId}, ${testBudgetId}, 'Groceries', 'E', 0)
    `;

    testItemId = randomUUID();
    await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES (${testItemId}, ${testBudgetId}, ${testAccountId}, ${testCategoryId}, 'Walmart', true, false, 0)
    `;

    testScheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${testScheduleId}, ${testItemId}, 10000, true, true, 1)
    `;

    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO item_event_changes (id, budget_id, item_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${randomUUID()}, ${testBudgetId}, ${testItemId}, ${testScheduleId}, 1, 10000, 'Walmart', ${tomorrow})
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM transactions WHERE item_id = ${testItemId}`;
    await sql`DELETE FROM transaction_hashes WHERE item_id = ${testItemId}`;
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM item_event_changes WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedules WHERE item_id = ${testItemId}`;
    await sql`DELETE FROM items WHERE id = ${testItemId}`;
    await sql`DELETE FROM categories WHERE id = ${testCategoryId}`;
    await sql`DELETE FROM accounts WHERE id = ${testAccountId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('a logical duplicate with a different hash is silently skipped (no crash, 0 added)', async () => {
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));

    // First call — original Plaid transaction with its hash.
    const originalHash = 'a'.repeat(16);
    const firstResult = await atomicOperations.bulkResolveTransactions(
      testUserId,
      testBudgetId,
      [
        {
          itemId: testItemId,
          scheduleId: testScheduleId,
          eventPos: 1,
          eventDueDate: tomorrow.toISOString(),
          isTracking: true,
          transaction: {
            amount: -10000,
            date: '2026-04-20',
            description: 'Walmart',
            hash: originalHash,
          },
          matchReason: 'exact_name' as const,
          confidence: 95,
        },
      ],
      'idempotency-test-first',
    );

    expect(firstResult.success).toBe(true);
    expect(firstResult.transactionsAddedCount).toBe(1);
    expect(firstResult.failedCount).toBe(0);

    // Second call — same logical transaction (same item/position/date/amount/description)
    // but with a DIFFERENT hash. This bypasses the hash dedup and previously
    // crashed the whole transaction with a unique-constraint violation.
    const newHash = 'b'.repeat(16);
    const secondResult = await atomicOperations.bulkResolveTransactions(
      testUserId,
      testBudgetId,
      [
        {
          itemId: testItemId,
          scheduleId: testScheduleId,
          eventPos: 1,
          eventDueDate: tomorrow.toISOString(),
          isTracking: true,
          transaction: {
            amount: -10000,
            date: '2026-04-20',
            description: 'Walmart',
            hash: newHash,
          },
          matchReason: 'exact_name' as const,
          confidence: 95,
        },
      ],
      'idempotency-test-second',
    );

    // No crash. The duplicate row is silently skipped — 0 added.
    expect(secondResult.failedCount).toBe(0);
    expect(secondResult.transactionsAddedCount).toBe(0);

    // Only one transactions row exists for this (item, position, date, amount, description).
    const txCount = await sql<Array<{ count: number }>>`
      SELECT COUNT(*)::INTEGER as count
      FROM transactions
      WHERE budget_id = ${testBudgetId}
        AND item_id = ${testItemId}
        AND position = 1
        AND date = '2026-04-20'
        AND amount = -10000
        AND description = 'Walmart'
    `;
    expect(txCount[0].count).toBe(1);
  });

  test('a same-hash re-submission is also a no-op (covered upstream by hash dedup)', async () => {
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    const sameHash = 'c'.repeat(16);

    const first = await atomicOperations.bulkResolveTransactions(
      testUserId,
      testBudgetId,
      [
        {
          itemId: testItemId,
          scheduleId: testScheduleId,
          eventPos: 1,
          eventDueDate: tomorrow.toISOString(),
          isTracking: true,
          transaction: {
            amount: -7777,
            date: '2026-04-21',
            description: 'Walmart-2',
            hash: sameHash,
          },
          matchReason: 'exact_name' as const,
          confidence: 95,
        },
      ],
      'same-hash-first',
    );
    expect(first.failedCount).toBe(0);
    expect(first.transactionsAddedCount).toBe(1);

    const second = await atomicOperations.bulkResolveTransactions(
      testUserId,
      testBudgetId,
      [
        {
          itemId: testItemId,
          scheduleId: testScheduleId,
          eventPos: 1,
          eventDueDate: tomorrow.toISOString(),
          isTracking: true,
          transaction: {
            amount: -7777,
            date: '2026-04-21',
            description: 'Walmart-2',
            hash: sameHash,
          },
          matchReason: 'exact_name' as const,
          confidence: 95,
        },
      ],
      'same-hash-second',
    );
    expect(second.failedCount).toBe(0);
    expect(second.transactionsAddedCount).toBe(0);
  });
});
