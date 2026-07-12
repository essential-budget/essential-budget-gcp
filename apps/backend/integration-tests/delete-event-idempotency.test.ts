/**
 * Deleting the same scheduled event twice must NOT create duplicate 'D' history
 * rows. Proven from the 2026-06-20 production logs: two delete-event calls for
 * the same item produced two different historyIds (the event "reappeared" after
 * an optimistic delete, so the user deleted it again). createHistoryEntry now
 * short-circuits a delete when the position is already in
 * schedule_deleted_positions, returning the existing entry.
 *
 * A delete -> undo -> delete sequence is still legitimate and DOES create a
 * fresh row, because undo removes the deleted position.
 */
import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createHistoryRepository } from '../src/repositories/history.repository';
import { redisService } from '../src/services/redis';
import { DateUtils, FlowEventStatus } from '@my-eb-app/shared';

describe('delete-event is idempotent (no duplicate D history rows)', () => {
  let testUserId: string;
  let testBudgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;
  let scheduleId: string;
  let publishSpy: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    testUserId = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${testUserId}, ${`firebase_${testUserId}`}, 'delete-idem-test@example.com')
    `;

    testBudgetId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${testBudgetId}, 'Delete Idempotency Test Budget', 'USD')
    `;

    await sql`
      INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
      VALUES (${testBudgetId}, ${testUserId}, 'delete-idem-test@example.com', 'owner', NOW())
    `;

    accountId = randomUUID();
    await sql`
      INSERT INTO accounts (id, budget_id, name, balance, sort_order)
      VALUES (${accountId}, ${testBudgetId}, 'Checking', 100000, 0)
    `;

    categoryId = randomUUID();
    await sql`
      INSERT INTO categories (id, budget_id, name, type, sort_order)
      VALUES (${categoryId}, ${testBudgetId}, 'Groceries', 'E', 0)
    `;

    itemId = randomUUID();
    await sql`
      INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, auto_pay, sort_order)
      VALUES (${itemId}, ${testBudgetId}, ${accountId}, ${categoryId}, 'Walmart', false, false, 0)
    `;

    scheduleId = randomUUID();
    await sql`
      INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
      VALUES (${scheduleId}, ${itemId}, 5000, true, true, 1)
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedule_deleted_positions WHERE schedule_id = ${scheduleId}`;
    await sql`DELETE FROM schedule_resolved_positions WHERE schedule_id = ${scheduleId}`;
    await sql`DELETE FROM flow_event_changes WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedules WHERE flow_id = ${itemId}`;
    await sql`DELETE FROM flows WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM categories WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM accounts WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budget_access WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM budgets WHERE id = ${testBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${testUserId}`;
  });

  beforeEach(async () => {
    // Isolate each test: clear any history/positions from a prior test.
    await sql`DELETE FROM history WHERE budget_id = ${testBudgetId}`;
    await sql`DELETE FROM schedule_deleted_positions WHERE schedule_id = ${scheduleId}`;
    publishSpy = spyOn(redisService, 'publish').mockImplementation(() =>
      Promise.resolve(),
    );
  });

  afterEach(() => {
    publishSpy.mockRestore();
  });

  function deleteEvent(pos: number) {
    const tomorrow = DateUtils.toDateAtNoon(new Date(Date.now() + 86400000));
    return createHistoryRepository({}).createHistoryEntry(
      testUserId,
      testBudgetId,
      {
        schId: scheduleId,
        pos,
        dueOn: tomorrow,
        payOn: tomorrow,
        amt: 5000,
        item: {
          id: itemId,
          nm: 'Walmart',
          act: accountId,
          cat: categoryId,
          trk: false,
        },
      },
      FlowEventStatus.Deleted,
      { skipSSE: true },
    );
  }

  async function deletedRowCount(pos: number): Promise<number> {
    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM history
      WHERE budget_id = ${testBudgetId}
        AND schedule_id = ${scheduleId}
        AND position = ${pos}
        AND status = ${FlowEventStatus.Deleted}
    `;
    return rows.length;
  }

  test('deleting the same event twice returns the same id and creates one row', async () => {
    const id1 = await deleteEvent(1);
    const id2 = await deleteEvent(1);

    expect(id1).toBeTruthy();
    expect(id2).toBe(id1);
    expect(await deletedRowCount(1)).toBe(1);
  });

  test('delete -> undo -> delete creates a fresh row (idempotency does not block a legitimate re-delete)', async () => {
    const historyRepository = createHistoryRepository({});

    const firstId = await deleteEvent(2);
    expect(await deletedRowCount(2)).toBe(1);

    // Undo removes the 'D' row and the deleted position.
    const undo = await historyRepository.undoHistoryItem(
      testUserId,
      testBudgetId,
      firstId,
      false,
    );
    expect(undo.success).toBe(true);
    expect(await deletedRowCount(2)).toBe(0);

    // Re-deleting is now legitimate and creates a new, distinct row.
    const secondId = await deleteEvent(2);
    expect(secondId).not.toBe(firstId);
    expect(await deletedRowCount(2)).toBe(1);
  });
});
