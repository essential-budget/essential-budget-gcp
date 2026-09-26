/**
 * Bug batch R005c: the undo of a no-transaction "mark paid" moves an account
 * balance, so it must name its actor (migration 154's
 * `accounts.last_modified_by`) BEFORE the balance UPDATE, in the same
 * transaction. Otherwise a collaborator's stale account save would read that
 * change as "unknown" instead of naming the person who undid it.
 *
 * Drives `HistoryRepository.undoHistoryItem` over a query-text-dispatching
 * `sql` stub (the pattern of history-reassert-hash-guards.test.ts) so the
 * statement ORDER is observable. The trigger itself is proven against a real
 * database in integration-tests/account-conflict-attribution.test.ts.
 */

import { describe, it, expect, spyOn, beforeAll, afterAll } from 'bun:test';
import type postgres from 'postgres';
import {
  HistoryRepository,
  createHistoryRepository,
} from '../history.repository';
import { FlowRepository } from '../flow.repository';
import { ReceiptRepository } from '../receipt.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';
const HISTORY = '55555555-5555-4555-8555-555555555555';
const ACCOUNT = '66666666-6666-4666-8666-666666666666';

/** Every statement, in order, as [normalized text, values]. */
function stubSql(log: Array<[string, unknown[]]>): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim();
    log.push([q, values]);
    if (q.startsWith('SELECT h.* FROM history h')) {
      return Promise.resolve([
        {
          id: HISTORY,
          budget_id: BUDGET,
          flow_id: ITEM,
          schedule_id: SCHEDULE,
          position: 1,
          status: 'R', // resolved with no transactions: a manual "mark paid"
          change_id: null,
          account_id: ACCOUNT,
          category_id: null,
          category_type: 'E',
          amount: '250',
          schedule_hash: 'sched-hash-1',
        },
      ]);
    }
    if (q.startsWith('SELECT i.id FROM flows i')) {
      return Promise.resolve([{ id: ITEM }]);
    }
    if (q.startsWith('SELECT s.id FROM schedules s')) {
      return Promise.resolve([{ id: SCHEDULE }]);
    }
    if (q.startsWith('SELECT a.id FROM accounts a')) {
      return Promise.resolve([{ id: ACCOUNT }]);
    }
    // The resolve recorded no transactions, so the undo reverses the balance.
    return Promise.resolve([]);
  };
  // Test double: a tagged-template function standing in for the transaction.
  return fn as unknown as postgres.TransactionSql;
}

// The schedule-hash gate and the post-restore fan-out are other surfaces.
// Spied inside this file's lifetime only (not at module load), so they never
// overlap another file's spies on the same prototypes in the one-process suite.
const spies: Array<{ mockRestore(): void }> = [];

beforeAll(() => {
  spies.push(
    spyOn(
      HistoryRepository.prototype as unknown as {
        generateScheduleHash: () => Promise<string>;
      },
      'generateScheduleHash',
    ).mockResolvedValue('sched-hash-1'),
    spyOn(FlowRepository.prototype, 'findById').mockResolvedValue(null),
    spyOn(ReceiptRepository.prototype, 'unstampHistoryId').mockResolvedValue(
      [],
    ),
  );
});

afterAll(() => {
  for (const spy of spies) spy.mockRestore();
});

describe('undoHistoryItem balance reversal names its actor (R005c)', () => {
  it('sets the transaction-local actor to the caller before reversing the balance', async () => {
    const log: Array<[string, unknown[]]> = [];
    await createHistoryRepository({
      transactionClient: stubSql(log),
      suppressEvents: true,
    }).undoHistoryItem(PG_USER, BUDGET, HISTORY, true);

    const setAt = log.findIndex(([q]) => q.includes('set_config'));
    const reverseAt = log.findIndex(([q]) =>
      q.startsWith('UPDATE accounts a SET balance'),
    );
    expect(reverseAt).toBeGreaterThan(-1);
    expect(setAt).toBeGreaterThan(-1);
    expect(setAt).toBeLessThan(reverseAt);
    expect(log[setAt][1]).toEqual([PG_USER]);
    // The reversal is the expense's negation: +250 back onto the account.
    expect(log[reverseAt][1]).toContain(250);
  });

  it('names no actor when the balance is left alone (reverse toggle off)', async () => {
    const log: Array<[string, unknown[]]> = [];
    await createHistoryRepository({
      transactionClient: stubSql(log),
      suppressEvents: true,
    }).undoHistoryItem(PG_USER, BUDGET, HISTORY, false);

    expect(log.some(([q]) => q.includes('set_config'))).toBe(false);
    expect(log.some(([q]) => q.startsWith('UPDATE accounts'))).toBe(false);
  });
});
