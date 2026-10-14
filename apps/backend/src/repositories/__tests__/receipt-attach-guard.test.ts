/**
 * Unit coverage for the D8 bank-match exclusivity guard in `attachReceipt` /
 * `bulkAttachReceipts` (itemized-association slice 3c). The guard's BEHAVIOR is
 * proven against a real DB in integration-tests/receipt-attach.test.ts +
 * receipt-bulk-attach.test.ts; this drives the repository methods over a
 * dispatching `sql` stub - a `transactionClient` makes `executeInTransaction` run
 * the body inline - so the guard's lines are exercised by the unit suite that
 * collects coverage from (the integration suite is not run under coverage).
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptRepository } from '../receipt.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';

/**
 * A dispatching sql stub: the receipt FOR UPDATE read returns an unlinked row (so
 * the version + not-already-linked checks pass); every attach/bulk UPDATE returns
 * NO row (the exclusivity guard blocked the bank-match link, or the bulk target is
 * skipped); the disambiguation read reports an existing itemized posting (the
 * broadened guard refuses a bank-match attach while ANY receipt_id-tagged
 * transaction exists, open or resolved).
 */
function stubSql(): postgres.TransactionSql {
  return ((strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    if (/UPDATE receipts r/.test(q)) return Promise.resolve([]);
    if (/SELECT 1 AS one FROM transactions/.test(q))
      return Promise.resolve([{ one: 1 }]);
    if (/FROM receipts r/.test(q))
      return Promise.resolve([
        { version: 1, schedule_id: null, history_id: null },
      ]);
    return Promise.resolve([]);
  }) as unknown as postgres.TransactionSql;
}

function repo() {
  // No firebaseUid -> publishReceiptUpdates short-circuits; transactionClient makes
  // executeInTransaction run the method body inline over the stub.
  return createReceiptRepository({ transactionClient: stubSql() });
}

describe('attachReceipt D8 exclusivity guard (unit, over stub)', () => {
  it('refuses a bank-match attach (txHash) when an open itemized posting exists', async () => {
    await expect(
      repo().attachReceipt(PG_USER, BUDGET, RECEIPT, {
        schId: SCHEDULE,
        pos: 1,
        mode: 'A',
        txHash: 'banktxhash000001',
      }),
    ).rejects.toThrow(/itemized postings|bank-matched/i);
  });

  it('an annotation-only attach (no txHash) skips the guard; a no-row UPDATE is the schedule-vanished error', async () => {
    // isBankMatch is false, so the exclusivity disambiguation is never consulted;
    // a no-row UPDATE means the schedule vanished, not a guard block.
    await expect(
      repo().attachReceipt(PG_USER, BUDGET, RECEIPT, {
        schId: SCHEDULE,
        pos: 2,
        mode: 'A',
      }),
    ).rejects.toThrow(/Event no longer exists/);
  });
});

describe('bulkAttachReceipts D8 exclusivity guard (unit, over stub)', () => {
  it('skips a bank-match target (txHash) whose guarded UPDATE matches no row', async () => {
    const { attached, skipped } = await repo().bulkAttachReceipts(
      PG_USER,
      BUDGET,
      [
        {
          receiptId: RECEIPT,
          schId: SCHEDULE,
          pos: 3,
          txHash: 'banktxhash000002',
        },
      ],
    );
    expect(attached).toHaveLength(0);
    expect(skipped).toEqual([RECEIPT]);
  });
});
