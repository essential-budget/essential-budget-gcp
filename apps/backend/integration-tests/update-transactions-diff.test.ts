/**
 * Integration tests for the diff-based `updateTransactions` and the
 * insert-time balance + account-SSE pipeline that backs the planner's
 * "save event change" flow.
 *
 * Behaviors covered (per FlowEventEditModal save path → POST /changes →
 * itemEventChangeRepository.updateTransactions):
 *   - No-op save: transactions array identical to DB → no SQL writes,
 *     UUIDs preserved, balance untouched.
 *   - Add 1 tx to existing N → 1 INSERT, original UUIDs preserved.
 *   - Edit amount on existing tx → 1 UPDATE, UUID preserved, balance net.
 *   - Edit description / date only → 1 UPDATE, no balance change.
 *   - Delete one tx → 1 DELETE, remaining UUIDs preserved.
 *   - Mixed (delete + update + insert) in a single call.
 *   - Empty → N: first tx insert.
 *   - N → Empty: full clear, balance reverses fully.
 *   - Income (+balance), expense (-balance), transfer (debit source, credit dest).
 *   - addTransaction single-add path.
 *   - addTransaction repeated calls accumulate.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createFlowEventChangeRepository } from '../src/repositories/flow-event-change.repository';
import { redisService } from '../src/services/redis';
import { DateUtils } from '@my-eb-app/shared';

// Initial seed balances (in cents).
const CHECKING_SEED = 100000; // $1,000
const SAVINGS_SEED = 50000; //   $500

describe('item-event-change repository: diff-based transaction updates', () => {
  let pgUserId: string;
  let firebaseUid: string;
  let budgetId: string;
  let checkingAccountId: string;
  let savingsAccountId: string;
  let expenseCategoryId: string;
  let incomeCategoryId: string;
  let transferCategoryId: string;
  let expenseItemId: string;
  let incomeItemId: string;
  let transferItemId: string;
  let expenseScheduleId: string;
  let incomeScheduleId: string;
  let transferScheduleId: string;

  // Stub Redis publish so tests don't depend on a running Redis. The real
  // publishes are non-blocking and `.catch`-handled, so the stub keeps the
  // code path identical to production.
  let publishSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
      Promise.resolve(),
    );

    pgUserId = randomUUID();
    firebaseUid = `firebase_${pgUserId}`;
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${pgUserId}, ${firebaseUid}, 'tx-diff-test@example.com')
    `;

    budgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${budgetId}, 'Update Tx Diff Test Budget', 'USD')
    `;
    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${budgetId}, ${pgUserId}, 'tx-diff-test@example.com', 'owner', NOW())
    `;

    checkingAccountId = randomUUID();
    savingsAccountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES
        (${checkingAccountId}, ${budgetId}, 'Checking', ${CHECKING_SEED}, 0),
        (${savingsAccountId},  ${budgetId}, 'Savings',  ${SAVINGS_SEED},  1)
    `;

    expenseCategoryId = randomUUID();
    incomeCategoryId = randomUUID();
    transferCategoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES
        (${expenseCategoryId},  ${budgetId}, 'Groceries', 'E', 0),
        (${incomeCategoryId},   ${budgetId}, 'Salary',    'I', 1),
        (${transferCategoryId}, ${budgetId}, 'Transfer',  'T', 2)
    `;

    expenseItemId = randomUUID();
    incomeItemId = randomUUID();
    transferItemId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES
        (${expenseItemId}, ${budgetId}, ${checkingAccountId}, ${expenseCategoryId}, 'Groceries', true,  false, 0),
        (${incomeItemId},  ${budgetId}, ${checkingAccountId}, ${incomeCategoryId},  'Salary',    true,  false, 1)
    `;
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, transfer_to_account_id, name, track_actuals, auto_pay, sort_order)
      VALUES (${transferItemId}, ${budgetId}, ${checkingAccountId}, ${transferCategoryId}, ${savingsAccountId}, 'Move to Savings', false, false, 2)
    `;

    expenseScheduleId = randomUUID();
    incomeScheduleId = randomUUID();
    transferScheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES
        (${expenseScheduleId},  ${expenseItemId},  5000,   true, true,  1),
        (${incomeScheduleId},   ${incomeItemId},   100000, true, false, 1),
        (${transferScheduleId}, ${transferItemId}, 20000,  true, false, 1)
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM transactions      WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM transaction_hashes WHERE flow_id IN (SELECT id FROM flows WHERE budget_id = ${budgetId})`;
    await sql`DELETE FROM flow_event_changes WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM schedules         WHERE flow_id IN (SELECT id FROM flows WHERE budget_id = ${budgetId})`;
    await sql`DELETE FROM flows             WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM categories        WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM accounts          WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM budget_access     WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM budgets           WHERE id = ${budgetId}`;
    await sql`DELETE FROM users             WHERE id = ${pgUserId}`;
    publishSpy.mockRestore();
  });

  beforeEach(async () => {
    // Reset balances and clear any txs / changes from prior tests so each
    // test runs against a known starting state.
    await sql`UPDATE accounts SET balance = ${CHECKING_SEED} WHERE id = ${checkingAccountId}`;
    await sql`UPDATE accounts SET balance = ${SAVINGS_SEED}  WHERE id = ${savingsAccountId}`;
    await sql`DELETE FROM transactions      WHERE budget_id = ${budgetId}`;
    await sql`DELETE FROM transaction_hashes WHERE flow_id IN (SELECT id FROM flows WHERE budget_id = ${budgetId})`;
    await sql`DELETE FROM flow_event_changes WHERE budget_id = ${budgetId}`;
  });

  // ---- helpers ----------------------------------------------------------

  /**
   * Set up an event-change with N pre-existing active transactions for the
   * expense item. Mimics state-after-prior-saves: each tx amount is also
   * subtracted from `accounts.balance` (insert-time impact), so the test's
   * starting balance reflects the txs already being recorded.
   */
  async function setupExpenseChange(initialTxAmounts: number[]): Promise<{
    changeId: string;
    txIds: string[];
  }> {
    const changeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${changeId}, ${budgetId}, ${expenseItemId}, ${expenseScheduleId}, 1, 5000, 'Groceries', ${tomorrow})
    `;

    const txIds: string[] = [];
    for (const amount of initialTxAmounts) {
      const txId = randomUUID();
      await sql`
        INSERT INTO transactions (id, budget_id, flow_id, schedule_id, position, amount, date, description, source)
        VALUES (${txId}, ${budgetId}, ${expenseItemId}, ${expenseScheduleId}, 1, ${amount}, '2026-04-20', 'Test', 'manual')
      `;
      // Mirror insert-time balance impact (expense → debit checking).
      await sql`UPDATE accounts SET balance = balance - ${amount} WHERE id = ${checkingAccountId}`;
      txIds.push(txId);
    }

    return { changeId, txIds };
  }

  function repo() {
    return createFlowEventChangeRepository({ firebaseUid });
  }

  async function getTransactionsForChange(changeId: string) {
    const [change] = await sql<
      Array<{ schedule_id: string; position: number }>
    >`
      SELECT schedule_id, position FROM flow_event_changes WHERE id = ${changeId}
    `;
    if (!change) return [];
    const rows = await sql<
      Array<{
        id: string;
        amount: string;
        date: Date;
        description: string | null;
      }>
    >`
      SELECT id, amount, date, description
      FROM transactions
      WHERE schedule_id = ${change.schedule_id}
        AND position    = ${change.position}
        AND in_history  = false
      ORDER BY date, id
    `;
    return rows.map((r) => ({
      id: r.id,
      amount: Number(r.amount),
      description: r.description,
      date: r.date,
    }));
  }

  async function getCheckingBalance(): Promise<number> {
    const [acc] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${checkingAccountId}
    `;
    return Number(acc.balance);
  }

  async function getSavingsBalance(): Promise<number> {
    const [acc] = await sql<Array<{ balance: string }>>`
      SELECT balance FROM accounts WHERE id = ${savingsAccountId}
    `;
    return Number(acc.balance);
  }

  // ---- tests: updateTransactions diff ----------------------------------

  test('no-op save (identical txs) — UUIDs preserved, balance unchanged', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000); // $880

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-20', description: 'Test' },
        { id: txIds[1], amount: 4000, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(after.map((t) => t.id).sort()).toEqual([...txIds].sort());
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000);
  });

  test('add 1 tx to existing 3 — original 3 UUIDs preserved, balance updated by new tx', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-20', description: 'Test' },
        { id: txIds[1], amount: 4000, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
        {
          id: 'tx_new_temp_id',
          amount: 6000,
          date: '2026-04-21',
          description: 'New',
        },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(4);
    // Original 3 UUIDs all still present.
    for (const id of txIds) {
      expect(after.some((t) => t.id === id)).toBe(true);
    }
    // The new tx got a fresh DB-generated UUID — not the temp id, not a collision.
    const newTx = after.find((t) => t.amount === 6000);
    expect(newTx).toBeDefined();
    expect(newTx!.id).not.toBe('tx_new_temp_id');
    expect(txIds).not.toContain(newTx!.id);

    // Net delta: +6000 expense → checking − $60 from prior state.
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000 - 6000);
  });

  test('edit amount on existing tx — UUID preserved, balance reflects net delta', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000);

    // Increase tx[1] from 4000 to 7500 (+3500 more expense).
    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-20', description: 'Test' },
        { id: txIds[1], amount: 7500, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(after.map((t) => t.id).sort()).toEqual([...txIds].sort());
    expect(after.find((t) => t.id === txIds[1])!.amount).toBe(7500);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000 - 3500);
  });

  test('edit description only — UUID preserved, no balance change', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);
    const balBefore = await getCheckingBalance();

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        {
          id: txIds[0],
          amount: 3000,
          date: '2026-04-20',
          description: 'Renamed!',
        },
        { id: txIds[1], amount: 4000, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(after.find((t) => t.id === txIds[0])!.description).toBe('Renamed!');
    // Balance unchanged because |amount| didn't change.
    expect(await getCheckingBalance()).toBe(balBefore);
  });

  test('edit date only — UUID preserved, no balance change', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);
    const balBefore = await getCheckingBalance();

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-25', description: 'Test' },
        { id: txIds[1], amount: 4000, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(after.map((t) => t.id).sort()).toEqual([...txIds].sort());
    expect(await getCheckingBalance()).toBe(balBefore);
  });

  test('delete one tx — remaining UUIDs preserved, balance reverses deleted amount', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-20', description: 'Test' },
        { id: txIds[2], amount: 5000, date: '2026-04-20', description: 'Test' },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(2);
    expect(after.map((t) => t.id).sort()).toEqual([txIds[0], txIds[2]].sort());
    expect(after.some((t) => t.id === txIds[1])).toBe(false);

    // Removed $40 of expense → balance ticks back up by 4000.
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000 + 4000);
  });

  test('mixed: delete + edit + add in a single call', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000, 4000, 5000]);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000);

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        // tx[0] omitted → DELETE
        { id: txIds[1], amount: 4000, date: '2026-04-20', description: 'Test' }, // unchanged → no-op
        { id: txIds[2], amount: 6500, date: '2026-04-20', description: 'Test' }, // edited → UPDATE
        {
          id: 'tx_temp_new',
          amount: 1000,
          date: '2026-04-22',
          description: 'New',
        }, // new   → INSERT
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(after.some((t) => t.id === txIds[0])).toBe(false);
    expect(after.some((t) => t.id === txIds[1])).toBe(true);
    expect(after.find((t) => t.id === txIds[2])!.amount).toBe(6500);
    const newTx = after.find((t) => t.amount === 1000);
    expect(newTx).toBeDefined();
    expect(newTx!.id).not.toBe('tx_temp_new');

    // oldSumAbs = 12000, newSumAbs = 4000 + 6500 + 1000 = 11500.
    // delta = -500 less expense → checking ticks back up by $5.
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000 + 500);
  });

  test('first add (empty change → 1 tx) — single insert, balance updated', async () => {
    const changeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${changeId}, ${budgetId}, ${expenseItemId}, ${expenseScheduleId}, 1, 5000, 'Groceries', ${tomorrow})
    `;
    expect(await getCheckingBalance()).toBe(CHECKING_SEED);

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        {
          id: 'tx_first',
          amount: 3000,
          date: '2026-04-20',
          description: 'First',
        },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(1);
    expect(after[0].amount).toBe(3000);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 3000);
  });

  test('clear all (N → 0) — full delete, balance reverses fully', async () => {
    const { changeId } = await setupExpenseChange([3000, 4000, 5000]);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 12000);

    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(0);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED);
  });

  test('income event — adds to balance, edit-amount math is symmetric with expense', async () => {
    const incomeChangeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${incomeChangeId}, ${budgetId}, ${incomeItemId}, ${incomeScheduleId}, 1, 100000, 'Salary', ${tomorrow})
    `;

    // Add a $500 income tx.
    await repo().updateTransactions(
      pgUserId,
      incomeChangeId,
      budgetId,
      incomeItemId,
      [
        {
          id: 'tx_temp_1',
          amount: 50000,
          date: '2026-04-20',
          description: 'Partial',
        },
      ],
    );
    expect(await getCheckingBalance()).toBe(CHECKING_SEED + 50000);

    // Look up the persisted UUID.
    const txs1 = await sql<Array<{ id: string }>>`
      SELECT id FROM transactions
      WHERE schedule_id = ${incomeScheduleId} AND position = 1 AND in_history = false
    `;
    expect(txs1).toHaveLength(1);
    const incomeTxId = txs1[0].id;

    // Edit amount up to $750 (+$250 income).
    await repo().updateTransactions(
      pgUserId,
      incomeChangeId,
      budgetId,
      incomeItemId,
      [
        {
          id: incomeTxId,
          amount: 75000,
          date: '2026-04-20',
          description: 'Partial',
        },
      ],
    );
    expect(await getCheckingBalance()).toBe(CHECKING_SEED + 75000);

    // UUID survived the edit.
    const txs2 = await sql<Array<{ id: string; amount: string }>>`
      SELECT id, amount FROM transactions
      WHERE schedule_id = ${incomeScheduleId} AND position = 1 AND in_history = false
    `;
    expect(txs2).toHaveLength(1);
    expect(txs2[0].id).toBe(incomeTxId);
    expect(Number(txs2[0].amount)).toBe(75000);
  });

  test('transfer event — both source and destination accounts updated atomically', async () => {
    const transferChangeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${transferChangeId}, ${budgetId}, ${transferItemId}, ${transferScheduleId}, 1, 20000, 'Move to Savings', ${tomorrow})
    `;
    expect(await getCheckingBalance()).toBe(CHECKING_SEED);
    expect(await getSavingsBalance()).toBe(SAVINGS_SEED);

    await repo().updateTransactions(
      pgUserId,
      transferChangeId,
      budgetId,
      transferItemId,
      [
        {
          id: 'tx_xfr',
          amount: 20000,
          date: '2026-04-20',
          description: 'Test',
        },
      ],
    );

    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 20000);
    expect(await getSavingsBalance()).toBe(SAVINGS_SEED + 20000);

    // Edit the transfer amount up: source debits more, destination credits more.
    const [tx] = await sql<Array<{ id: string }>>`
      SELECT id FROM transactions
      WHERE schedule_id = ${transferScheduleId} AND position = 1 AND in_history = false
    `;
    await repo().updateTransactions(
      pgUserId,
      transferChangeId,
      budgetId,
      transferItemId,
      [{ id: tx.id, amount: 35000, date: '2026-04-20', description: 'Test' }],
    );

    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 35000);
    expect(await getSavingsBalance()).toBe(SAVINGS_SEED + 35000);
  });

  test('unknown UUID in payload (e.g., row was deleted in another session) — falls into INSERT', async () => {
    const { changeId, txIds } = await setupExpenseChange([3000]);

    // Send a UUID that doesn't exist in DB (someone else deleted it).
    const ghostUuid = randomUUID();
    await repo().updateTransactions(
      pgUserId,
      changeId,
      budgetId,
      expenseItemId,
      [
        { id: txIds[0], amount: 3000, date: '2026-04-20', description: 'Test' },
        {
          id: ghostUuid,
          amount: 2000,
          date: '2026-04-21',
          description: 'Recreated',
        },
      ],
    );

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(2);
    // tx[0] preserved.
    expect(after.some((t) => t.id === txIds[0])).toBe(true);
    // The ghost is recreated with a fresh DB-generated UUID — NOT the
    // ghostUuid the caller sent. The provided id is treated as advisory
    // only when it doesn't match the DB.
    const recreated = after.find((t) => t.amount === 2000);
    expect(recreated).toBeDefined();
    expect(recreated!.id).not.toBe(ghostUuid);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 3000 - 2000);
  });

  // ---- tests: addTransaction -------------------------------------------

  test('addTransaction (single) — inserts row and updates balance', async () => {
    const changeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${changeId}, ${budgetId}, ${expenseItemId}, ${expenseScheduleId}, 1, 5000, 'Groceries', ${tomorrow})
    `;
    expect(await getCheckingBalance()).toBe(CHECKING_SEED);

    await repo().addTransaction(pgUserId, changeId, budgetId, {
      amount: 2500,
      date: new Date('2026-04-20'),
      description: 'Manual',
    });

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(1);
    expect(after[0].amount).toBe(2500);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 2500);
  });

  test('addTransaction repeated calls accumulate balance updates', async () => {
    const changeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${changeId}, ${budgetId}, ${expenseItemId}, ${expenseScheduleId}, 1, 5000, 'Groceries', ${tomorrow})
    `;

    const r = repo();
    await r.addTransaction(pgUserId, changeId, budgetId, {
      amount: 1000,
      date: new Date('2026-04-20'),
    });
    await r.addTransaction(pgUserId, changeId, budgetId, {
      amount: 2000,
      date: new Date('2026-04-21'),
    });
    await r.addTransaction(pgUserId, changeId, budgetId, {
      amount: 3000,
      date: new Date('2026-04-22'),
    });

    const after = await getTransactionsForChange(changeId);
    expect(after).toHaveLength(3);
    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 6000);
  });

  test('addTransaction on a transfer item updates BOTH accounts', async () => {
    const changeId = randomUUID();
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    await sql`
      INSERT INTO flow_event_changes (id, budget_id, flow_id, schedule_id, position, amount, name, pay_on_date)
      VALUES (${changeId}, ${budgetId}, ${transferItemId}, ${transferScheduleId}, 1, 20000, 'Move to Savings', ${tomorrow})
    `;

    await repo().addTransaction(pgUserId, changeId, budgetId, {
      amount: 15000,
      date: new Date('2026-04-20'),
      description: 'Manual transfer',
    });

    expect(await getCheckingBalance()).toBe(CHECKING_SEED - 15000);
    expect(await getSavingsBalance()).toBe(SAVINGS_SEED + 15000);
  });
});
