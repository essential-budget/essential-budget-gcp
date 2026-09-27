/**
 * Unit tests for the shared Plaid sync persistence module (D-065).
 *
 * The contract these pin is an ORDERING contract, and ordering is what the
 * defect got wrong, so the tests record the exact sequence of repository
 * calls rather than only their arguments:
 *
 *   - every row of every batch is written BEFORE any cursor moves
 *   - all of it runs inside ONE transaction, on the transaction's client
 *   - a failure anywhere aborts before the cursor is touched
 *
 * The repositories are swapped through the module's own deps holder (call-time
 * wrappers), so no process-global `mock.module` is needed and no other test
 * file's view of db/config or the repositories is disturbed.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  normalizePlaidSyncResult,
  persistPlaidSyncBatches,
  isEmptyPlaidSyncBatch,
  plaidSyncPersistenceDeps,
  type PlaidSyncBatch,
  type PlaidSyncResultInput,
} from '../plaid-sync-persistence';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const TX_CLIENT = { marker: 'transaction-client' };

type Call = { op: string; args: unknown[]; client: unknown };

const realDeps = { ...plaidSyncPersistenceDeps };

let calls: Call[];
/** Op name -> error to throw the first time that op runs. */
let failures: Map<string, Error>;

function record(op: string, client: unknown) {
  return async (...args: unknown[]) => {
    calls.push({ op, args, client });
    const failure = failures.get(op);
    if (failure) {
      failures.delete(op);
      throw failure;
    }
  };
}

beforeEach(() => {
  calls = [];
  failures = new Map();

  plaidSyncPersistenceDeps.transaction = (async (
    fn: (client: unknown) => Promise<unknown>,
  ) => {
    calls.push({ op: 'transaction:begin', args: [], client: null });
    try {
      const result = await fn(TX_CLIENT);
      calls.push({ op: 'transaction:commit', args: [], client: null });
      return result;
    } catch (err) {
      calls.push({ op: 'transaction:rollback', args: [], client: null });
      throw err;
    }
  }) as unknown as typeof plaidSyncPersistenceDeps.transaction;

  plaidSyncPersistenceDeps.createPlaidRepository = ((client: unknown) =>
    ({
      updateItemCursor: record('updateItemCursor', client),
    }) as unknown as ReturnType<
      typeof plaidSyncPersistenceDeps.createPlaidRepository
    >) as typeof plaidSyncPersistenceDeps.createPlaidRepository;

  plaidSyncPersistenceDeps.createPlaidSyncRepository = ((client: unknown) =>
    ({
      storeSyncedTransactions: record('storeSyncedTransactions', client),
      updateSyncedTransactions: record('updateSyncedTransactions', client),
      removeSyncedTransactions: record('removeSyncedTransactions', client),
    }) as unknown as ReturnType<
      typeof plaidSyncPersistenceDeps.createPlaidSyncRepository
    >) as typeof plaidSyncPersistenceDeps.createPlaidSyncRepository;
});

afterEach(() => {
  Object.assign(plaidSyncPersistenceDeps, realDeps);
});

function row(id: string, accountId = 'db-account-1') {
  return {
    plaidAccountId: accountId,
    plaidTransactionId: id,
    date: '2026-08-01',
    description: 'Coffee',
    amount: -450,
    hash: `hash-${id}`,
    merchantName: null,
    counterparties: [],
    paymentPayee: null,
    paymentPayer: null,
    categoryPrimary: null,
  };
}

function batch(overrides: Partial<PlaidSyncBatch> = {}): PlaidSyncBatch {
  return {
    itemId: 'item-1',
    previousCursor: 'cursor-old',
    nextCursor: 'cursor-new',
    added: [row('tx-1')],
    modified: [],
    removed: [],
    ...overrides,
  };
}

const ops = () => calls.map((c) => c.op);

describe('persistPlaidSyncBatches ordering (D-065)', () => {
  it('writes every row before it advances the cursor, inside one transaction', async () => {
    await persistPlaidSyncBatches(PG_USER, [
      batch({
        added: [row('tx-1')],
        modified: [row('tx-2')],
        removed: ['tx-3'],
      }),
    ]);

    expect(ops()).toEqual([
      'transaction:begin',
      'storeSyncedTransactions',
      'updateSyncedTransactions',
      'removeSyncedTransactions',
      'updateItemCursor',
      'transaction:commit',
    ]);
  });

  it('runs every write on the transaction client, never the ambient one', async () => {
    await persistPlaidSyncBatches(PG_USER, [batch()]);

    const writes = calls.filter((c) => !c.op.startsWith('transaction:'));
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(write.client).toBe(TX_CLIENT);
    }
  });

  it('holds back EVERY cursor until EVERY item has stored its rows', async () => {
    await persistPlaidSyncBatches(PG_USER, [
      batch({ itemId: 'item-1', added: [row('tx-1')] }),
      batch({ itemId: 'item-2', added: [row('tx-2', 'db-account-2')] }),
    ]);

    const firstCursor = ops().indexOf('updateItemCursor');
    const lastStore = ops().lastIndexOf('storeSyncedTransactions');
    expect(firstCursor).toBeGreaterThan(lastStore);
    expect(ops().filter((o) => o === 'updateItemCursor')).toHaveLength(2);
  });

  it('does not advance the cursor when storage fails', async () => {
    failures.set('storeSyncedTransactions', new Error('deadlock detected'));

    await expect(persistPlaidSyncBatches(PG_USER, [batch()])).rejects.toThrow(
      'deadlock detected',
    );

    expect(ops()).not.toContain('updateItemCursor');
    expect(ops()).toContain('transaction:rollback');
  });

  it('rolls the stored rows back when the cursor write itself fails', async () => {
    failures.set('updateItemCursor', new Error('connection reset'));

    await expect(persistPlaidSyncBatches(PG_USER, [batch()])).rejects.toThrow(
      'connection reset',
    );

    // The rollback is the database's job; what this asserts is that the
    // storage write and the cursor write shared one transaction, so there is
    // a rollback for the storage write to be undone by.
    expect(ops()).toEqual([
      'transaction:begin',
      'storeSyncedTransactions',
      'updateSyncedTransactions',
      'removeSyncedTransactions',
      'updateItemCursor',
      'transaction:rollback',
    ]);
  });

  it('passes the user id and the batch rows through unchanged', async () => {
    const added = [row('tx-1')];
    await persistPlaidSyncBatches(PG_USER, [
      batch({ added, removed: ['gone-1'] }),
    ]);

    const store = calls.find((c) => c.op === 'storeSyncedTransactions')!;
    expect(store.args[0]).toBe(PG_USER);
    expect(store.args[1]).toEqual(added);

    const remove = calls.find((c) => c.op === 'removeSyncedTransactions')!;
    expect(remove.args[1]).toEqual(['gone-1']);

    const cursor = calls.find((c) => c.op === 'updateItemCursor')!;
    expect(cursor.args).toEqual([PG_USER, 'item-1', 'cursor-new']);
  });

  it('opens no transaction when there is nothing to write', async () => {
    await persistPlaidSyncBatches(PG_USER, []);
    await persistPlaidSyncBatches(PG_USER, [
      batch({ added: [], nextCursor: 'cursor-old' }),
    ]);

    expect(calls).toEqual([]);
  });

  it('still writes rows for an item whose cursor did not move', async () => {
    // Plaid can return updates with an unchanged cursor; the rows must land
    // even though the watermark stands still.
    await persistPlaidSyncBatches(PG_USER, [
      batch({ nextCursor: 'cursor-old', added: [row('tx-1')] }),
    ]);

    expect(ops()).toContain('storeSyncedTransactions');
    expect(ops()).not.toContain('updateItemCursor');
  });

  it('skips a no-op item but still persists the item beside it', async () => {
    await persistPlaidSyncBatches(PG_USER, [
      batch({ itemId: 'quiet', added: [], nextCursor: 'cursor-old' }),
      batch({ itemId: 'busy', added: [row('tx-9')] }),
    ]);

    const cursor = calls.find((c) => c.op === 'updateItemCursor')!;
    expect(cursor.args[1]).toBe('busy');
    expect(ops().filter((o) => o === 'storeSyncedTransactions')).toHaveLength(
      1,
    );
  });
});

describe('isEmptyPlaidSyncBatch', () => {
  it('is empty only when no rows move and the cursor stands still', () => {
    expect(
      isEmptyPlaidSyncBatch(batch({ added: [], nextCursor: 'cursor-old' })),
    ).toBe(true);
    expect(isEmptyPlaidSyncBatch(batch({ added: [row('tx-1')] }))).toBe(false);
    expect(
      isEmptyPlaidSyncBatch(
        batch({ added: [], modified: [row('tx-1')], nextCursor: 'cursor-old' }),
      ),
    ).toBe(false);
    expect(
      isEmptyPlaidSyncBatch(
        batch({ added: [], removed: ['tx-1'], nextCursor: 'cursor-old' }),
      ),
    ).toBe(false);
    expect(isEmptyPlaidSyncBatch(batch({ added: [] }))).toBe(false);
  });

  it('treats a first-ever sync (null previous cursor) as work', () => {
    expect(
      isEmptyPlaidSyncBatch(
        batch({ added: [], previousCursor: null, nextCursor: 'cursor-new' }),
      ),
    ).toBe(false);
  });
});

describe('normalizePlaidSyncResult', () => {
  const plaidTx = (
    overrides: Partial<PlaidSyncResultInput['added'][number]> = {},
  ): PlaidSyncResultInput['added'][number] => ({
    transactionId: 'plaid-tx-1',
    accountId: 'plaid-account-1',
    date: '2026-08-01',
    name: 'STARBUCKS #123',
    merchantName: null,
    amount: 4.5,
    isoCurrencyCode: 'USD',
    pending: false,
    counterparties: [],
    paymentPayee: null,
    paymentPayer: null,
    ...overrides,
  });

  const map = new Map([['plaid-account-1', 'db-account-1']]);

  it('carries identity onto added and modified rows without changing description or hash', async () => {
    const identity = {
      merchantName: null,
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      paymentPayee: 'JOHN SMITH',
      paymentPayer: null,
      personalFinanceCategory: { primary: 'TRANSFER_OUT' },
    };
    const bare = await normalizePlaidSyncResult(
      {
        added: [plaidTx({ name: 'Zelle payment to JOHN SMITH Conf# 88213' })],
        modified: [],
        removed: [],
      },
      map,
    );
    const rows = await normalizePlaidSyncResult(
      {
        added: [
          plaidTx({
            ...identity,
            name: 'Zelle payment to JOHN SMITH Conf# 88213',
          }),
        ],
        modified: [
          plaidTx({
            ...identity,
            transactionId: 'plaid-tx-2',
            paymentPayee: null,
            paymentPayer: 'JANE DOE',
          }),
        ],
        removed: [],
      },
      map,
    );

    expect(rows.added[0]).toMatchObject({
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      paymentPayee: 'JOHN SMITH',
      paymentPayer: null,
      merchantName: null,
      categoryPrimary: 'TRANSFER_OUT',
    });
    expect(rows.modified[0]).toMatchObject({
      paymentPayee: null,
      paymentPayer: 'JANE DOE',
    });
    // Identity rides along; the stored description and hash do not move.
    expect(rows.added[0].description).toBe(bare.added[0].description);
    expect(rows.added[0].hash).toBe(bare.added[0].hash);
  });

  it('maps Plaid accounts to our account ids and money to minor units', async () => {
    const rows = await normalizePlaidSyncResult(
      { added: [plaidTx()], modified: [], removed: [] },
      map,
    );

    expect(rows.added).toHaveLength(1);
    expect(rows.added[0].plaidAccountId).toBe('db-account-1');
    expect(rows.added[0].plaidTransactionId).toBe('plaid-tx-1');
    // Plaid positive = money out; we store expenses negative, in cents.
    expect(rows.added[0].amount).toBe(-450);
    expect(rows.added[0].description).toBe('STARBUCKS');
    expect(rows.added[0].hash.length).toBeGreaterThan(0);
    expect(rows.unknownAccountCount).toBe(0);
  });

  it('skips pending transactions in both added and modified', async () => {
    const rows = await normalizePlaidSyncResult(
      {
        added: [plaidTx({ pending: true })],
        modified: [plaidTx({ transactionId: 'plaid-tx-2', pending: true })],
        removed: [],
      },
      map,
    );

    expect(rows.added).toEqual([]);
    expect(rows.modified).toEqual([]);
    expect(rows.unknownAccountCount).toBe(0);
  });

  it('normalizes modified transactions the same way as added', async () => {
    const rows = await normalizePlaidSyncResult(
      {
        added: [],
        modified: [plaidTx({ transactionId: 'plaid-tx-2', amount: 12 })],
        removed: [],
      },
      map,
    );

    expect(rows.modified).toHaveLength(1);
    expect(rows.modified[0].plaidTransactionId).toBe('plaid-tx-2');
    expect(rows.modified[0].amount).toBe(-1200);
  });

  it('counts, and drops, transactions for an account we have no row for', async () => {
    const rows = await normalizePlaidSyncResult(
      {
        added: [plaidTx({ accountId: 'plaid-account-unknown' })],
        modified: [
          plaidTx({
            transactionId: 'plaid-tx-2',
            accountId: 'plaid-account-unknown',
          }),
        ],
        removed: [],
      },
      map,
    );

    expect(rows.added).toEqual([]);
    expect(rows.modified).toEqual([]);
    expect(rows.unknownAccountCount).toBe(2);
  });

  it('passes removed transaction ids straight through', async () => {
    const rows = await normalizePlaidSyncResult(
      {
        added: [],
        modified: [],
        removed: [{ transactionId: 'gone-1' }, { transactionId: 'gone-2' }],
      },
      map,
    );

    expect(rows.removed).toEqual(['gone-1', 'gone-2']);
  });

  it('falls back to USD when Plaid omits the currency', async () => {
    const rows = await normalizePlaidSyncResult(
      {
        added: [plaidTx({ isoCurrencyCode: null, amount: 1.5 })],
        modified: [],
        removed: [],
      },
      map,
    );

    expect(rows.added[0].amount).toBe(-150);
  });
});
