/**
 * Unit coverage for the slice 7b-3 / D9 wiring in `ReceiptRepository.delete` and
 * `.detachReceipt`: both pass this repository's SSE context (firebaseUid /
 * correlationId / eventQueue) into `reverseReceiptPostings`, so reversing a cash
 * receipt's postings broadcasts the restored balance as an account-update event for
 * the before/after toast. The DB behaviour is proven in
 * integration-tests/receipt-association-confirm.test.ts; this drives both methods
 * over a dispatching `sql` stub (a `transactionClient` makes `executeInTransaction`
 * run the body inline) and captures published events via an `eventQueue`, so the
 * unit suite that diff-coverage reads exercises the threaded-opts lines.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptRepository } from '../receipt.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM = '44444444-4444-4444-8444-444444444444';

// A minimal not-Record-mode, not-bank-matched, image-less receipt row: skips the
// Record-mode branch, the version check, and the image-deletion path.
const receiptRow = {
  id: RECEIPT,
  budget_id: BUDGET,
  schedule_id: null,
  position: null,
  history_id: null,
  attach_mode: null,
  matched_transaction_hash: null,
  paid_from_account_id: null,
  dismissed_reconciliation_hashes: null,
  parse_status: 'parsed',
  parse_error: null,
  merchant_raw: null,
  merchant_normalized: null,
  store_address_raw: null,
  store_city: null,
  store_state: null,
  store_postal: null,
  store_country: null,
  receipt_date: null,
  subtotal_amount: null,
  tax_amount: null,
  tip_amount: null,
  total_amount: null,
  currency: 'USD',
  image_path: null,
  thumbnail_path: null,
  image_phash: null,
  image_sha256: null,
  line_item_count: 1,
  parse_model: null,
  parse_confidence: null,
  user_corrected: false,
  fingerprint: null,
  needs_review: false,
  created_by_user_id: null,
  image_segment_count: null,
  capture_method: null,
  is_pdf: null,
  upload_batch_id: null,
  duplicate_of_receipt_id: null,
  adjusts_receipt_id: null,
  created_at: new Date(),
  updated_at: new Date(),
  version: 1,
};

// One cash posting (balance_applied=true) the reversal removes, restoring +1900.
const cashPosting = {
  flow_id: ITEM,
  position: 1,
  hash: null,
  amount: 1900,
  balance_applied: true,
};

function stubSql(): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    // The reversal's open-posting DELETE.
    if (/DELETE FROM transactions t/.test(q))
      return Promise.resolve([cashPosting]);
    if (/DELETE FROM transaction_hashes/.test(q)) return Promise.resolve([]);
    if (/DELETE FROM receipt_transaction_lines/.test(q))
      return Promise.resolve([]);
    // applyTransactionBalanceImpact's item read (joins categories for the
    // per-item sign). The vacated-composite's item findById (`SELECT i.*`)
    // deliberately returns no row below, so that composite carries bare
    // removal keys - full-item hydration is integration territory.
    if (/INNER JOIN categories c/.test(q))
      return Promise.resolve([
        {
          id: ITEM,
          account_id: ACC,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ]);
    if (/SELECT i\.\* FROM flows i/.test(q)) return Promise.resolve([]);
    if (/UPDATE\s+accounts\s+a/.test(q))
      return Promise.resolve([{ balance: 0 }]); // -1900 reversed -> 0
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/FROM\s+accounts\s+a/.test(q))
      return Promise.resolve([
        {
          id: values[0],
          budget_id: BUDGET,
          name: 'Checking',
          description: null,
          balance: 0,
          icon_name: null,
          sort_order: 0,
          type: 1,
          version: 1,
          updated_at: new Date(),
          plaid_account_id: null,
        },
      ]);
    // The detach UPDATE ... RETURNING r.* returns the (now-unlinked) receipt row.
    if (/UPDATE receipts r/.test(q)) return Promise.resolve([receiptRow]);
    // The initial FOR UPDATE read of the receipt.
    if (/FROM receipts r/.test(q)) return Promise.resolve([receiptRow]);
    // DELETE FROM receipts r and anything else.
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function repo(queue: DataChangeEvent[]) {
  return createReceiptRepository({
    transactionClient: stubSql(),
    firebaseUid: 'fb-uid',
    correlationId: 'cid-own',
    eventQueue: queue,
  });
}

type QueuedAccountEvent = DataChangeEvent & {
  entityId?: string;
  balanceChange?: { before: number; after: number };
  balanceSource?: string;
};

function accountEvents(queue: DataChangeEvent[]): QueuedAccountEvent[] {
  return (queue as QueuedAccountEvent[]).filter(
    (e) => e.eventType === 'account',
  );
}

type QueuedCompositeEvent = DataChangeEvent & {
  affectedEntities?: { flows?: string[]; changeRecords?: string[] };
  context?: { action?: string };
};

/** The vacated-event refresh queued when reversed postings are not re-posted. */
function vacatedComposites(queue: DataChangeEvent[]): QueuedCompositeEvent[] {
  return (queue as QueuedCompositeEvent[]).filter(
    (e) =>
      e.eventType === 'composite' && e.context?.action === 'receipt-reverse',
  );
}

describe('ReceiptRepository balance-reversal broadcast (D9 / slice 7b-3)', () => {
  it('delete broadcasts the restored balance as a receipt-sourced account event', async () => {
    const queue: DataChangeEvent[] = [];
    const out = await repo(queue).delete(PG_USER, BUDGET, RECEIPT);
    expect(out).toEqual({ imagePaths: [] });

    const accts = accountEvents(queue);
    expect(accts).toHaveLength(1);
    expect(accts[0].entityId).toBe(ACC);
    expect(accts[0].balanceChange).toEqual({ before: -1900, after: 0 });
    expect(accts[0].balanceSource).toBe('receipt');
    expect(accts[0].correlationId).toBe('cid-own');

    // Nothing re-posts on delete, so the reversed event is vacated: a
    // composite tells clients to drop its (now-recordless) change record.
    const composites = vacatedComposites(queue);
    expect(composites).toHaveLength(1);
    expect(composites[0].affectedEntities?.changeRecords).toEqual([
      `${ITEM}|1`,
    ]);
  });

  it('detachReceipt broadcasts the restored balance as a receipt-sourced account event', async () => {
    const queue: DataChangeEvent[] = [];
    const out = await repo(queue).detachReceipt(PG_USER, BUDGET, RECEIPT);
    expect(out?.removedTransaction).toBe(true);

    const accts = accountEvents(queue);
    expect(accts).toHaveLength(1);
    expect(accts[0].entityId).toBe(ACC);
    expect(accts[0].balanceChange).toEqual({ before: -1900, after: 0 });
    expect(accts[0].balanceSource).toBe('receipt');

    // Detach re-posts nothing either: the vacated-event refresh rides along.
    const composites = vacatedComposites(queue);
    expect(composites).toHaveLength(1);
    expect(composites[0].affectedEntities?.changeRecords).toEqual([
      `${ITEM}|1`,
    ]);
  });
});

describe('ReceiptRepository.delete keepTransactions branch', () => {
  it('detaches the postings (nulls receipt_id) and reverses no balance', async () => {
    const queries: string[] = [];
    const sql = ((strings: TemplateStringsArray) => {
      const q = strings.join(' ');
      queries.push(q);
      if (/FROM receipts r/.test(q)) return Promise.resolve([receiptRow]);
      return Promise.resolve([]);
    }) as unknown as postgres.TransactionSql;
    const queue: DataChangeEvent[] = [];
    const r = createReceiptRepository({
      transactionClient: sql,
      firebaseUid: 'fb-uid',
      correlationId: 'cid',
      eventQueue: queue,
    });

    const out = await r.delete(PG_USER, BUDGET, RECEIPT, undefined, {
      keepTransactions: true,
    });

    expect(out).toEqual({ imagePaths: [] });
    // Detached the OPEN transactions (null receipt_id, scoped to in_history =
    // false) instead of reversing them; a resolved/history row is never written.
    expect(
      queries.some((q) =>
        /UPDATE transactions t[\s\S]*SET receipt_id = NULL[\s\S]*in_history = false/.test(
          q,
        ),
      ),
    ).toBe(true);
    expect(queries.some((q) => /DELETE FROM transactions t/.test(q))).toBe(
      false,
    );
    // No balance moved -> no account-update broadcast.
    expect(accountEvents(queue)).toHaveLength(0);
  });
});

/**
 * Slice 6.1: the Record-mode and settlement paths read/write the renamed
 * flow_id column. A configurable stub drives:
 * - delete/detach of a Record-mode receipt (removes the receipt-generated
 *   transaction and its (flow_id, hash) dedup guard),
 * - delete with keepTransactions vacating rows keyed by flow_id,
 * - applySettlement keying the processed bank hash on a posted Flow.
 */
describe('ReceiptRepository Record-mode + settlement paths (renamed flow_id)', () => {
  function richStub(
    captured: { query: string; values: unknown[] }[],
    opts: {
      receipt?: Record<string, unknown>;
      unlinkedRows?: unknown[];
      postedRow?: unknown[];
      deferredRows?: unknown[];
    },
  ): postgres.TransactionSql {
    const rec = { ...receiptRow, ...(opts.receipt ?? {}) };
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      captured.push({ query: q, values });
      if (/DELETE FROM transactions t/.test(q))
        return Promise.resolve([{ flow_id: ITEM, position: 1 }]);
      if (/UPDATE transactions t/.test(q))
        return Promise.resolve(opts.unlinkedRows ?? []);
      if (/DELETE FROM transaction_hashes/.test(q)) return Promise.resolve([]);
      if (/DELETE FROM receipt_transaction_lines/.test(q))
        return Promise.resolve([]);
      if (/balance_deferred = true/.test(q))
        return Promise.resolve(opts.deferredRows ?? []);
      if (/SELECT t\.flow_id FROM transactions t/.test(q))
        return Promise.resolve(opts.postedRow ?? [{ flow_id: ITEM }]);
      if (/INSERT INTO transaction_hashes/.test(q)) return Promise.resolve([]);
      if (/INNER JOIN categories c/.test(q))
        return Promise.resolve([
          {
            id: ITEM,
            account_id: ACC,
            transfer_to_account_id: null,
            category_type: 'E',
          },
        ]);
      if (/SELECT i\.\* FROM flows i/.test(q)) return Promise.resolve([]);
      if (/UPDATE\s+accounts\s+a/.test(q))
        return Promise.resolve([{ balance: 0 }]);
      if (/FROM\s+accounts\s+a/.test(q))
        return Promise.resolve([
          {
            id: values[0],
            budget_id: BUDGET,
            name: 'Checking',
            description: null,
            balance: 0,
            icon_name: null,
            sort_order: 0,
            type: 1,
            version: 1,
            updated_at: new Date(),
            plaid_account_id: null,
          },
        ]);
      if (/budget_row/.test(q))
        return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
      if (/UPDATE receipts r/.test(q)) return Promise.resolve([rec]);
      if (/FROM receipts r/.test(q)) return Promise.resolve([rec]);
      return Promise.resolve([]);
    };
    return fn as unknown as postgres.TransactionSql;
  }

  function richRepo(
    captured: { query: string; values: unknown[] }[],
    opts: Parameters<typeof richStub>[1],
    queue: DataChangeEvent[] = [],
  ) {
    return createReceiptRepository({
      transactionClient: richStub(captured, opts),
      firebaseUid: 'fb-uid',
      correlationId: 'cid-own',
      eventQueue: queue,
    });
  }

  it('detachReceipt on a Record-mode receipt removes the generated transaction and its flow-keyed hash', async () => {
    const captured: { query: string; values: unknown[] }[] = [];
    const r = richRepo(captured, {
      receipt: { attach_mode: 'R', matched_transaction_hash: 'bankhash1' },
    });
    await r.detachReceipt(PG_USER, BUDGET, RECEIPT);

    const del = captured.find((c) =>
      /DELETE FROM transactions t/.test(c.query),
    )!;
    expect(del.query).toContain('RETURNING t.flow_id');
    const hashDel = captured.find((c) =>
      /DELETE FROM transaction_hashes th/.test(c.query),
    )!;
    expect(hashDel.query).toContain('th.flow_id = ANY(');
    expect(hashDel.values.some((v) => Array.isArray(v) && v[0] === ITEM)).toBe(
      true,
    );
  });

  it('delete keepTransactions vacates the kept rows under their flow_id keys', async () => {
    const captured: { query: string; values: unknown[] }[] = [];
    const queue: DataChangeEvent[] = [];
    const r = richRepo(
      captured,
      { unlinkedRows: [{ flow_id: ITEM, position: 4 }] },
      queue,
    );
    await r.delete(PG_USER, BUDGET, RECEIPT, undefined, {
      keepTransactions: true,
    });

    const unlink = captured.find((c) => /UPDATE transactions t/.test(c.query))!;
    expect(unlink.query).toContain('RETURNING t.flow_id, t.position');
    const composite = (queue as QueuedCompositeEvent[]).find(
      (e) => e.eventType === 'composite',
    );
    expect(composite).toBeDefined();
    expect(composite!.affectedEntities?.changeRecords).toEqual([`${ITEM}|4`]);
  });

  it('delete of a Record-mode receipt removes the generated transaction + dedup hash', async () => {
    const captured: { query: string; values: unknown[] }[] = [];
    const r = richRepo(captured, {
      receipt: { attach_mode: 'R', matched_transaction_hash: 'bankhash2' },
    });
    await r.delete(PG_USER, BUDGET, RECEIPT);

    const del = captured.find((c) =>
      /DELETE FROM transactions t/.test(c.query),
    )!;
    expect(del.values).toContain('bankhash2');
    const hashDel = captured.find((c) =>
      /DELETE FROM transaction_hashes th/.test(c.query),
    )!;
    expect(hashDel.query).toContain('th.flow_id = ANY(');
  });

  it('applySettlement keys the processed bank hash on a Flow the receipt posted to', async () => {
    const captured: { query: string; values: unknown[] }[] = [];
    const r = richRepo(captured, {});
    const out = await r.applySettlement(PG_USER, BUDGET, RECEIPT, {
      hash: 'bankhash3',
      date: '2026-06-15',
      description: 'WALMART',
      amount: -2500,
    });
    expect(out).not.toBeNull();

    const postedRead = captured.find((c) =>
      /SELECT t\.flow_id FROM transactions t/.test(c.query),
    )!;
    expect(postedRead.query).toContain('t.receipt_id =');
    const hashInsert = captured.find((c) =>
      /INSERT INTO transaction_hashes/.test(c.query),
    )!;
    expect(hashInsert.query).toContain('(flow_id, hash, processed_date)');
    expect(
      hashInsert.values.some((v) => Array.isArray(v) && v[0] === ITEM),
    ).toBe(true);
  });

  it('applySettlement publishes the account whose deferred receipt balance was applied', async () => {
    const queue: DataChangeEvent[] = [];
    const r = richRepo(
      [],
      {
        deferredRows: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            flow_id: ITEM,
            amount: -2500,
          },
        ],
      },
      queue,
    );
    await r.applySettlement(PG_USER, BUDGET, RECEIPT, {
      hash: 'bankhash5',
      date: '2026-06-15',
      description: 'WALMART',
      amount: -2500,
    });
    const accts = accountEvents(queue);
    expect(accts).toHaveLength(1);
    expect(accts[0].entityId).toBe(ACC);
    expect(accts[0].balanceSource).toBe('receipt');
    expect(accts[0].balanceChange).toBeDefined();
  });

  it('applySettlement throws the flow-worded error when nothing posted', async () => {
    const r = richRepo([], { postedRow: [] });
    await expect(
      r.applySettlement(PG_USER, BUDGET, RECEIPT, {
        hash: 'bankhash4',
        date: '2026-06-15',
        description: 'WALMART',
        amount: -2500,
      }),
    ).rejects.toThrow('Receipt has not posted any tracked flows');
  });
});
