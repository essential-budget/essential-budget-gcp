/**
 * Undo's `reverseBalance` flag must be ignored for resolved events whose
 * balance impact was applied at transaction-insert time. The transactions
 * are restored to active state by the undo (in_history = false), so they
 * keep their original balance impact — reversing here on top would
 * double-decrement.
 *
 * This is the server-side enforcement of the same rule the dialog
 * surfaces: for tracked events with at least one transaction, the
 * "Reverse Balance Change" toggle is suppressed in the UI. The backend
 * gate exists so a manual override can't produce an inconsistent
 * balance.
 *
 * Companion test: the no-transaction "mark paid" case still reverses
 * balance when the toggle is on — that's the only path where the resolve
 * actually moved balance, so undoing has to undo it.
 */

import { describe, test, expect, beforeAll, afterAll, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { atomicOperations } from '../src/services/AtomicOperations';
import { createHistoryRepository } from '../src/repositories/history.repository';
import { redisService } from '../src/services/redis';
import { DateUtils, FlowEventStatus } from '@my-eb-app/shared';

describe('undoHistoryItem ignores reverseBalance for resolved events with archived transactions', () => {
  let testUserId: string;
  let testBudgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;
  let scheduleId: string;

  const startingBalance = 100000; // $1,000.00
  const txMagnitude = 4000; // $40.00 expense

  beforeAll(async () => {
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'undo-gate-test@example.com')
    `;

    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Undo Gate Test Budget', 'USD')
    `;

    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'undo-gate-test@example.com', 'owner', NOW())
    `;

    accountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${accountId}, ${testBudgetId}, 'Checking', ${startingBalance}, 0)
    `;

    categoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${categoryId}, ${testBudgetId}, 'Groceries', 'E', 0)
    `;

    itemId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES (${itemId}, ${testBudgetId}, ${accountId}, ${categoryId}, 'Walmart', true, false, 0)
    `;

    scheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${scheduleId}, ${itemId}, ${txMagnitude}, true, true, 1)
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM transactions WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM transaction_hashes WHERE flow_id = ${itemId}`;
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM flow_event_changes WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedules WHERE flow_id = ${itemId}`;
    await sql`DELETE FROM flows WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM categories WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM accounts WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('undoing a tracked-with-txs resolve does NOT reverse balance, even with reverseBalance=true', async () => {
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));

    // Reset balance for this test so assertions don't depend on prior runs.
    await sql`
      UPDATE accounts SET balance = ${startingBalance} WHERE id = ${accountId}
    `;

    const publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
      Promise.resolve(),
    );

    try {
      // Insert a transaction via bulk-resolve. This both:
      //   - applies balance impact (account drops by txMagnitude × -1)
      //   - resolves the event (creates history with archived tx,
      //     in_history = true)
      //
      // The budgeted amount equals txMagnitude. For tracked items,
      // bulk-resolve only resolves once total spent meets or exceeds
      // the budgeted amount.
      const bulkResult = await atomicOperations.bulkResolveTransactions(
        testUserId,
        testBudgetId,
        [
          {
            itemId,
            scheduleId,
            eventPos: 1,
            eventDueDate: tomorrow.toISOString(),
            isTracking: true,
            transaction: {
              amount: txMagnitude,
              date: '2026-04-20',
              description: 'Walmart',
              // transactions.hash is varchar(16); keep this exactly 16 chars.
              hash: 'undogatetxhash01',
            },
            matchReason: 'exact_name' as const,
            confidence: 95,
          },
        ],
        'undo-gate-test',
      );

      expect(bulkResult.success).toBe(true);
      expect(bulkResult.resolvedCount).toBe(1);

      // Pre-undo: balance reflects the inserted tx.
      const [postResolveAccount] = await sql<Array<{ balance: string }>>`
        SELECT balance FROM accounts WHERE id = ${accountId}
      `;
      expect(Number(postResolveAccount.balance)).toBe(
        startingBalance - txMagnitude,
      );

      // Find the history record we just created.
      const [historyRow] = await sql<Array<{ id: string }>>`
        SELECT id FROM history
        WHERE budget_id = ${testBudgetId}
          AND flow_id = ${itemId}
          AND status = ${FlowEventStatus.Resolved}
      `;
      expect(historyRow).toBeTruthy();

      // Bulk-resolve creates the change record AFTER its initial
      // changeMap snapshot, so the inserted history row has
      // change_id = null even though transactions are archived against
      // it. Verify both: the orphan-tx state in the DB, and that
      // findById's fallback synthesizes chg.txs anyway so the dialog's
      // hasArchivedTxs gate engages and the toggle is suppressed.
      const [historyRowChangeId] = await sql<
        Array<{ change_id: string | null }>
      >`
        SELECT change_id FROM history WHERE id = ${historyRow.id}
      `;
      expect(historyRowChangeId.change_id).toBeNull();

      const historyRepository = createHistoryRepository({});
      const fetched = await historyRepository.findById(
        testUserId,
        testBudgetId,
        historyRow.id,
      );
      expect(fetched).toBeTruthy();
      expect(fetched!.chg).toBeTruthy();
      expect(fetched!.chg!.txs).toHaveLength(1);
      expect(Number(fetched!.chg!.txs![0].amount)).toBe(txMagnitude);

      // Now undo the resolve with reverseBalance=true (the user override
      // path). The backend gate must see that historyTransactions.length
      // > 0 and skip balance reversal entirely — otherwise it would
      // double-decrement the balance.
      const undoResult = await historyRepository.undoHistoryItem(
        testUserId,
        testBudgetId,
        historyRow.id,
        true, // reverseBalance — explicitly testing the override case
      );

      expect(undoResult.success).toBe(true);

      // CRITICAL ASSERTION: balance is unchanged from the pre-undo state.
      // The transactions are restored as active and retain their
      // insert-time balance impact, which is the correct post-undo state.
      const [postUndoAccount] = await sql<Array<{ balance: string }>>`
        SELECT balance FROM accounts WHERE id = ${accountId}
      `;
      expect(Number(postUndoAccount.balance)).toBe(
        startingBalance - txMagnitude,
      );

      // The archived transactions are restored to active.
      const restoredTxs = await sql<
        Array<{ in_history: boolean; history_id: string | null }>
      >`
        SELECT in_history, history_id FROM transactions
        WHERE budget_id = ${testBudgetId}
          AND flow_id = ${itemId}
      `;
      expect(restoredTxs).toHaveLength(1);
      expect(restoredTxs[0].in_history).toBe(false);
      expect(restoredTxs[0].history_id).toBeNull();

      // The history record is gone.
      const remainingHistory = await sql`
        SELECT id FROM history WHERE id = ${historyRow.id}
      `;
      expect(remainingHistory).toHaveLength(0);
    } finally {
      publishSpy.mockRestore();
    }
  });
});

describe('undoHistoryItem still reverses balance for the no-transaction (manual mark-paid) case', () => {
  let testUserId: string;
  let testBudgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;
  let scheduleId: string;

  const startingBalance = 100000;
  const budgetAmount = 25000; // $250.00 expense

  beforeAll(async () => {
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'undo-no-tx-test@example.com')
    `;

    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Undo No-Tx Test Budget', 'USD')
    `;

    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'undo-no-tx-test@example.com', 'owner', NOW())
    `;

    accountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${accountId}, ${testBudgetId}, 'Checking', ${startingBalance}, 0)
    `;

    categoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${categoryId}, ${testBudgetId}, 'Rent', 'E', 0)
    `;

    itemId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES (${itemId}, ${testBudgetId}, ${accountId}, ${categoryId}, 'Apartment Rent', false, false, 0)
    `;

    scheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${scheduleId}, ${itemId}, ${budgetAmount}, true, false, 1)
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM transactions WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM flow_event_changes WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedules WHERE flow_id = ${itemId}`;
    await sql`DELETE FROM flows WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM categories WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM accounts WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  test('undoing a no-tx mark-paid resolve restores the original balance when reverseBalance=true', async () => {
    // Reset for test isolation.
    await sql`
      UPDATE accounts SET balance = ${startingBalance} WHERE id = ${accountId}
    `;

    // Resolve the event directly via createHistoryEntry — no transactions.
    // The resolve flow moves balance by ±|budgetAmount| with category sign.
    const historyRepository = createHistoryRepository({});

    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    const historyId = await historyRepository.createHistoryEntry(
      testUserId,
      testBudgetId,
      {
        schId: scheduleId,
        pos: 1,
        dueOn: tomorrow,
        payOn: tomorrow,
        amt: budgetAmount,
        item: {
          id: itemId,
          nm: 'Apartment Rent',
          act: accountId,
          cat: categoryId,
          trk: false,
        },
      },
      FlowEventStatus.Resolved,
      { skipSSE: true },
    );

    // Resolve moved balance by -budgetAmount (expense).
    const [postResolveAccount] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${accountId}
    `;
    expect(Number(postResolveAccount.balance)).toBe(
      startingBalance - budgetAmount,
    );

    // Undo with reverseBalance=true. With no archived transactions, the
    // gate falls through to the reversal branch and restores the balance.
    const undoResult = await historyRepository.undoHistoryItem(
      testUserId,
      testBudgetId,
      historyId,
      true,
    );
    expect(undoResult.success).toBe(true);

    // Balance restored to its starting value.
    const [postUndoAccount] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${accountId}
    `;
    expect(Number(postUndoAccount.balance)).toBe(startingBalance);
  });

  test('undoing a no-tx mark-paid resolve leaves balance untouched when reverseBalance=false', async () => {
    // Reset for test isolation.
    await sql`
      UPDATE accounts SET balance = ${startingBalance} WHERE id = ${accountId}
    `;

    const historyRepository = createHistoryRepository({});

    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    const historyId = await historyRepository.createHistoryEntry(
      testUserId,
      testBudgetId,
      {
        schId: scheduleId,
        pos: 2,
        dueOn: tomorrow,
        payOn: tomorrow,
        amt: budgetAmount,
        item: {
          id: itemId,
          nm: 'Apartment Rent',
          act: accountId,
          cat: categoryId,
          trk: false,
        },
      },
      FlowEventStatus.Resolved,
      { skipSSE: true },
    );

    // After resolve: balance dropped.
    const [postResolveAccount] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${accountId}
    `;
    expect(Number(postResolveAccount.balance)).toBe(
      startingBalance - budgetAmount,
    );

    // Undo with reverseBalance=false: balance stays at the post-resolve
    // value (the user explicitly opted out of the reversal).
    const undoResult = await historyRepository.undoHistoryItem(
      testUserId,
      testBudgetId,
      historyId,
      false,
    );
    expect(undoResult.success).toBe(true);

    const [postUndoAccount] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${accountId}
    `;
    expect(Number(postUndoAccount.balance)).toBe(
      startingBalance - budgetAmount,
    );
  });
});
