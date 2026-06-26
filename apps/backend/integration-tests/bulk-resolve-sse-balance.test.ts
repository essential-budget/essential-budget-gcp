/**
 * Bulk-resolve must emit a single composite SSE event whose `data.accounts`
 * carries every account whose balance was touched by the batch.
 *
 * Per-event resolves run with `skipSSE: true` so the only SSE for a bulk
 * operation is the consolidated one published after the loop. Without
 * `data.accounts`, the frontend has no way to render the new balances and
 * the UI shows stale numbers until the next refetch.
 */

import { describe, test, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { atomicOperations } from '../src/services/AtomicOperations';
import { redisService } from '../src/services/redis';
import { DateUtils } from '@my-eb-app/shared';

describe('bulk-resolve emits one composite SSE with affected accounts', () => {
  let testUserId: string;
  let testBudgetId: string;
  let accountAId: string;
  let accountBId: string;
  let categoryId: string;
  let itemAId: string;
  let itemBId: string;
  let scheduleAId: string;
  let scheduleBId: string;

  const startingBalance = 100000;
  // Amounts in `transactions.amount` are unsigned magnitudes by design;
  // the sign is derived from the linked event's category type when balance
  // is updated (see history.repository.ts createHistoryEntry).
  const expenseAmountA = 10000; // $100 magnitude — items use category type 'E'
  const expenseAmountB = 5000; // $50 magnitude

  beforeAll(async () => {
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'bulk-sse-test@example.com')
    `;

    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Bulk SSE Test Budget', 'USD')
    `;

    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'bulk-sse-test@example.com', 'owner', NOW())
    `;

    accountAId = randomUUID();
    accountBId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES
        (${accountAId}, ${testBudgetId}, 'Checking', ${startingBalance}, 0),
        (${accountBId}, ${testBudgetId}, 'Savings',  ${startingBalance}, 1)
    `;

    categoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${categoryId}, ${testBudgetId}, 'Groceries', 'E', 0)
    `;

    itemAId = randomUUID();
    itemBId = randomUUID();
    await sql`
      INSERT INTO items (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES
        (${itemAId}, ${testBudgetId}, ${accountAId}, ${categoryId}, 'Walmart', true, false, 0),
        (${itemBId}, ${testBudgetId}, ${accountBId}, ${categoryId}, 'Costco',  true, false, 1)
    `;

    scheduleAId = randomUUID();
    scheduleBId = randomUUID();
    await sql`
      INSERT INTO schedules (id, item_id, amount, is_repeating, is_weekly, interval_every)
      VALUES
        (${scheduleAId}, ${itemAId}, 10000, true, true, 1),
        (${scheduleBId}, ${itemBId},  5000, true, true, 1)
    `;

    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO item_event_changes (id, budget_id, item_id, schedule_id, position, amount, name, pay_on_date)
      VALUES
        (${randomUUID()}, ${testBudgetId}, ${itemAId}, ${scheduleAId}, 1, 10000, 'Walmart', ${tomorrow}),
        (${randomUUID()}, ${testBudgetId}, ${itemBId}, ${scheduleBId}, 1,  5000, 'Costco',  ${tomorrow})
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM transactions WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM transaction_hashes WHERE item_id IN (${itemAId}, ${itemBId})`;
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM item_event_changes WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedules WHERE item_id IN (${itemAId}, ${itemBId})`;
    await sql`DELETE FROM items WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM categories WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM accounts WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('updates every touched balance and publishes one event with data.accounts', async () => {
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));

    // Stub publish so the test isolates from Redis availability and so we can
    // count and inspect the call. The real publish is non-blocking and
    // `.catch`-handled; replacing it with a resolved-promise stub keeps the
    // bulk operation on the same control flow it has in production.
    const publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
      Promise.resolve(),
    );

    try {
      const result = await atomicOperations.bulkResolveTransactions(
        testUserId,
        testBudgetId,
        [
          {
            itemId: itemAId,
            scheduleId: scheduleAId,
            eventPos: 1,
            eventDueDate: tomorrow.toISOString(),
            isTracking: true,
            transaction: {
              amount: expenseAmountA,
              date: '2026-04-20',
              description: 'Walmart',
              hash: 'a'.repeat(16),
            },
            matchReason: 'exact_name' as const,
            confidence: 95,
          },
          {
            itemId: itemBId,
            scheduleId: scheduleBId,
            eventPos: 1,
            eventDueDate: tomorrow.toISOString(),
            isTracking: true,
            transaction: {
              amount: expenseAmountB,
              date: '2026-04-20',
              description: 'Costco',
              hash: 'b'.repeat(16),
            },
            matchReason: 'exact_name' as const,
            confidence: 95,
          },
        ],
        'bulk-sse-test',
      );

      expect(result.success).toBe(true);
      expect(result.resolvedCount).toBe(2);
      expect(result.failedCount).toBe(0);

      // Both balances reflect the resolve — bulk-resolve must touch every
      // affected account, not just one.
      const balances = await sql<Array<{ id: string; balance: string }>>`
        SELECT id, balance FROM accounts WHERE id IN (${accountAId}, ${accountBId})
      `;
      const balanceMap = new Map(
        balances.map((b) => [b.id, Number(b.balance)]),
      );
      // Expense category derives -1 sign on the magnitude when balance updates,
      // so each account drops by the unsigned magnitude inserted on it.
      expect(balanceMap.get(accountAId)).toBe(startingBalance - expenseAmountA);
      expect(balanceMap.get(accountBId)).toBe(startingBalance - expenseAmountB);

      // Exactly ONE composite SSE on data-changes — not one per resolved event.
      const dataChannelCalls = publishSpy.mock.calls.filter(
        (call) => call[0] === 'data-changes',
      );
      expect(dataChannelCalls).toHaveLength(1);

      // The composite carries the post-update balance for every touched
      // account under data.accounts, so the frontend can re-render without a
      // refetch.
      const event = dataChannelCalls[0][1] as unknown as {
        data: {
          accounts: Array<{ id: string; bal: number }>;
          balanceChanges: Array<{
            accountId: string;
            before: number;
            after: number;
          }>;
          source: string;
        };
      };
      expect(event.data.accounts).toHaveLength(2);
      const eventBalances = new Map(
        event.data.accounts.map((a) => [a.id, a.bal]),
      );
      expect(eventBalances.get(accountAId)).toBe(
        startingBalance - expenseAmountA,
      );
      expect(eventBalances.get(accountBId)).toBe(
        startingBalance - expenseAmountB,
      );

      // Slice 7b / D9: the SAME composite carries server-authoritative
      // per-account before/after + the source tag for the balance toast.
      expect(event.data.balanceChanges).toHaveLength(2);
      const changes = new Map(
        event.data.balanceChanges.map((c) => [c.accountId, c]),
      );
      expect(changes.get(accountAId)).toEqual({
        accountId: accountAId,
        before: startingBalance,
        after: startingBalance - expenseAmountA,
      });
      expect(changes.get(accountBId)).toEqual({
        accountId: accountBId,
        before: startingBalance,
        after: startingBalance - expenseAmountB,
      });
      // No balanceSource passed -> defaults to the generic 'transaction' tag.
      expect(event.data.source).toBe('transaction');
    } finally {
      publishSpy.mockRestore();
    }
  });
});
