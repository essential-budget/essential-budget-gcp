/**
 * The budget-analysis refresh's per-Item transaction sync (D-065).
 *
 * This is the path that shipped the defect: it advanced the Plaid cursor
 * immediately after the fetch, stored rows afterwards, shared no transaction
 * between them, dropped `modified`/`removed` while advancing past them, and
 * filtered the STORED set to one budget's accounts while advancing the whole
 * Item's cursor. Each of those is pinned below.
 *
 * The Plaid client and the repository arrive as parameters, and the database
 * writes are observed through the persistence module's own deps holder, so no
 * process-global `mock.module` is needed.
 */
import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import {
  plaidAnalysisDeps,
  syncItemTransactionsForAnalysis,
  syncPlaidDataForAnalysis,
} from '../plaid-budget.helpers';
import {
  plaidSyncPersistenceDeps,
  type PlaidSyncResultInput,
} from '../plaid-sync-persistence';
import { FIRST_OCCURRENCE_WINDOW_DAYS } from '@my-eb-app/shared';

const PG_USER = '22222222-2222-4222-8222-222222222222';
const ITEM = { id: 'item-uuid', transactions_cursor: 'cursor-old' };

type Call = { op: string; args: unknown[] };

const realDeps = { ...plaidSyncPersistenceDeps };
const realAnalysisDeps = { ...plaidAnalysisDeps };
let calls: Call[];
let cursorWriteError: Error | null;

const record =
  (op: string) =>
  async (...args: unknown[]) => {
    calls.push({ op, args });
    if (op === 'updateItemCursor' && cursorWriteError) throw cursorWriteError;
  };

beforeEach(() => {
  calls = [];
  cursorWriteError = null;

  plaidSyncPersistenceDeps.transaction = (async (
    fn: (client: unknown) => Promise<unknown>,
  ) => {
    calls.push({ op: 'transaction:begin', args: [] });
    try {
      const result = await fn({});
      calls.push({ op: 'transaction:commit', args: [] });
      return result;
    } catch (err) {
      calls.push({ op: 'transaction:rollback', args: [] });
      throw err;
    }
  }) as unknown as typeof plaidSyncPersistenceDeps.transaction;

  plaidSyncPersistenceDeps.createPlaidRepository = (() =>
    ({
      updateItemCursor: record('updateItemCursor'),
    }) as unknown as ReturnType<
      typeof plaidSyncPersistenceDeps.createPlaidRepository
    >) as typeof plaidSyncPersistenceDeps.createPlaidRepository;

  plaidSyncPersistenceDeps.createPlaidSyncRepository = (() =>
    ({
      storeSyncedTransactions: record('storeSyncedTransactions'),
      updateSyncedTransactions: record('updateSyncedTransactions'),
      removeSyncedTransactions: record('removeSyncedTransactions'),
    }) as unknown as ReturnType<
      typeof plaidSyncPersistenceDeps.createPlaidSyncRepository
    >) as typeof plaidSyncPersistenceDeps.createPlaidSyncRepository;
});

afterEach(() => {
  Object.assign(plaidSyncPersistenceDeps, realDeps);
  Object.assign(plaidAnalysisDeps, realAnalysisDeps);
});

/** Two accounts on the Item; only the first is linked to the budget. */
const ITEM_ACCOUNTS = [
  { id: 'db-linked', account_id: 'plaid-linked' },
  { id: 'db-other-budget', account_id: 'plaid-other-budget' },
];

function plaidTx(
  overrides: Partial<PlaidSyncResultInput['added'][number]> = {},
): PlaidSyncResultInput['added'][number] {
  return {
    transactionId: 'plaid-tx-1',
    accountId: 'plaid-linked',
    date: '2026-08-01',
    name: 'GROCER',
    merchantName: null,
    amount: 25,
    isoCurrencyCode: 'USD',
    pending: false,
    counterparties: [],
    paymentPayee: null,
    paymentPayer: null,
    ...overrides,
  };
}

function deps(
  result: Partial<PlaidSyncResultInput & { nextCursor: string }> = {},
  overrides: { syncTransactions?: () => Promise<never> } = {},
) {
  return {
    getAccountsByItemId: async () => ITEM_ACCOUNTS,
    syncTransactions:
      overrides.syncTransactions ??
      (async () => ({
        added: [],
        modified: [],
        removed: [],
        nextCursor: 'cursor-new',
        ...result,
      })),
  };
}

const ops = () => calls.map((c) => c.op);
const argsOf = (op: string) => calls.find((c) => c.op === op)?.args ?? [];

describe('syncItemTransactionsForAnalysis (D-065)', () => {
  it('stores the window before it advances the cursor, in one transaction', async () => {
    const { transactionSyncOk } = await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      deps({ added: [plaidTx()] }),
    );

    expect(transactionSyncOk).toBe(true);
    expect(ops()).toEqual([
      'transaction:begin',
      'storeSyncedTransactions',
      'updateSyncedTransactions',
      'removeSyncedTransactions',
      'updateItemCursor',
      'transaction:commit',
    ]);
    expect(argsOf('updateItemCursor')).toEqual([
      PG_USER,
      ITEM.id,
      'cursor-new',
    ]);
  });

  it('persists modified and removed updates instead of advancing past them', async () => {
    await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      deps({
        modified: [plaidTx({ transactionId: 'plaid-tx-2', amount: 31 })],
        removed: [{ transactionId: 'plaid-tx-3' }],
      }),
    );

    const modified = argsOf('updateSyncedTransactions')[1] as Array<{
      plaidTransactionId: string;
      amount: number;
    }>;
    expect(modified).toHaveLength(1);
    expect(modified[0].plaidTransactionId).toBe('plaid-tx-2');
    expect(modified[0].amount).toBe(-3100);

    expect(argsOf('removeSyncedTransactions')[1]).toEqual(['plaid-tx-3']);
  });

  it('carries identity (payee, counterparties, category) into both writes', async () => {
    // Migration 156: the analysis sync path is the second writer of
    // plaid_synced_transactions, so it must store identity exactly as the
    // sync route does, on added AND modified rows.
    const zelle = {
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      paymentPayee: 'JOHN SMITH',
      personalFinanceCategory: { primary: 'TRANSFER_OUT' },
    };
    await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      deps({
        added: [plaidTx({ ...zelle, name: 'Zelle payment to JOHN SMITH' })],
        modified: [plaidTx({ ...zelle, transactionId: 'plaid-tx-2' })],
      }),
    );

    for (const op of ['storeSyncedTransactions', 'updateSyncedTransactions']) {
      const [row] = argsOf(op)[1] as Array<Record<string, unknown>>;
      expect(row).toMatchObject({
        counterparties: [{ name: 'Zelle', type: 'payment_app' }],
        paymentPayee: 'JOHN SMITH',
        paymentPayer: null,
        merchantName: null,
        categoryPrimary: 'TRANSFER_OUT',
      });
    }
  });

  it('persists every account of the Item, not only the ones this budget links', async () => {
    // The cursor advances for the whole Item, so a transaction filtered out
    // here is filtered out forever, including for the other budget that links
    // the sibling account.
    await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      deps({
        added: [
          plaidTx(),
          plaidTx({
            transactionId: 'plaid-tx-sibling',
            accountId: 'plaid-other-budget',
          }),
        ],
      }),
    );

    const stored = argsOf('storeSyncedTransactions')[1] as Array<{
      plaidAccountId: string;
    }>;
    expect(stored.map((r) => r.plaidAccountId).sort()).toEqual([
      'db-linked',
      'db-other-budget',
    ]);
  });

  it('returns the account map so the streams leg reuses one query', async () => {
    const accountQueries: Array<[string, string]> = [];
    const { plaidAccountIdToDbId } = await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      {
        ...deps(),
        getAccountsByItemId: async (pgUserId, itemId) => {
          accountQueries.push([pgUserId, itemId]);
          return ITEM_ACCOUNTS;
        },
      },
    );

    expect(accountQueries).toEqual([[PG_USER, ITEM.id]]);
    expect(plaidAccountIdToDbId.get('plaid-linked')).toBe('db-linked');
    expect(plaidAccountIdToDbId.get('plaid-other-budget')).toBe(
      'db-other-budget',
    );
  });

  it('reports a fetch failure without advancing the cursor or throwing', async () => {
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { transactionSyncOk, plaidAccountIdToDbId } =
        await syncItemTransactionsForAnalysis(PG_USER, ITEM, 'access-token', {
          ...deps(),
          syncTransactions: async () => {
            throw new Error('Plaid 500');
          },
        });

      // Not thrown: recurring streams are an independent signal, and the
      // analysis still runs on stored data.
      expect(transactionSyncOk).toBe(false);
      expect(plaidAccountIdToDbId.size).toBe(2);
      expect(calls).toEqual([]);
      expect(
        warnSpy.mock.calls.some(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('Transaction sync failed'),
        ),
      ).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('reports a persistence failure and leaves the cursor for the next sync', async () => {
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    cursorWriteError = new Error('connection reset');
    try {
      const { transactionSyncOk } = await syncItemTransactionsForAnalysis(
        PG_USER,
        ITEM,
        'access-token',
        deps({ added: [plaidTx()] }),
      );

      expect(transactionSyncOk).toBe(false);
      expect(ops()).toContain('transaction:rollback');
      expect(ops()).not.toContain('transaction:commit');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('writes nothing when Plaid reports no changes at all', async () => {
    const { transactionSyncOk } = await syncItemTransactionsForAnalysis(
      PG_USER,
      ITEM,
      'access-token',
      deps({ nextCursor: 'cursor-old' }),
    );

    expect(transactionSyncOk).toBe(true);
    expect(calls).toEqual([]);
  });

  it('carries a first-ever sync through with a null previous cursor', async () => {
    await syncItemTransactionsForAnalysis(
      PG_USER,
      { id: 'fresh-item', transactions_cursor: null },
      'access-token',
      deps({ added: [plaidTx()] }),
    );

    expect(argsOf('updateItemCursor')).toEqual([
      PG_USER,
      'fresh-item',
      'cursor-new',
    ]);
  });
});

describe('syncPlaidDataForAnalysis wiring', () => {
  const LINK = {
    plaid_account_id: 'db-linked',
    budget_account_id: 'budget-account-1',
    account_name: 'Everyday Checking',
  };

  function wireAnalysisDeps(overrides: {
    syncTransactions?: () => Promise<never>;
    getRecurringTransactions?: () => Promise<never>;
    storedRows?: unknown[];
    onReadSince?: (since: Date) => void;
  }) {
    plaidAnalysisDeps.createPlaidRepository = (() => ({
      getBudgetAccountLinks: async () => [LINK],
      getItemsByUserId: async () => [
        {
          id: 'item-uuid',
          status: 'active',
          transactions_cursor: 'cursor-old',
        },
      ],
      getAccessToken: async () => 'access-token',
      getAccountsByItemId: async () => ITEM_ACCOUNTS,
    })) as unknown as typeof plaidAnalysisDeps.createPlaidRepository;
    plaidAnalysisDeps.createPlaidSyncRepository = (() => ({
      upsertRecurringStreams: async () => undefined,
      deleteOrphanedStreams: async () => undefined,
      getSyncedTransactionsByAccountIdsSince: async (
        _pgUserId: string,
        _accountIds: string[],
        since: Date,
      ) => {
        overrides.onReadSince?.(since);
        return overrides.storedRows ?? [];
      },
      getActiveStreamsByAccountIds: async () => [],
    })) as unknown as typeof plaidAnalysisDeps.createPlaidSyncRepository;
    plaidAnalysisDeps.createPlaidClient = async () => ({
      syncTransactions:
        overrides.syncTransactions ??
        (async () => ({
          added: [plaidTx()],
          modified: [],
          removed: [],
          nextCursor: 'cursor-new',
        })),
      getRecurringTransactions:
        overrides.getRecurringTransactions ??
        (async () => ({ inflowStreams: [], outflowStreams: [] })),
    });
  }

  it('returns null without touching Plaid when the budget links no accounts', async () => {
    plaidAnalysisDeps.createPlaidRepository = (() => ({
      getBudgetAccountLinks: async () => [],
    })) as unknown as typeof plaidAnalysisDeps.createPlaidRepository;
    plaidAnalysisDeps.createPlaidClient = async () => {
      throw new Error('Plaid must not be reached');
    };

    expect(
      await syncPlaidDataForAnalysis('user-1', 'budget-1', 'corr-1'),
    ).toBeNull();
  });

  it('defaults to the real repositories and Plaid client', async () => {
    // The deps holder is a TEST seam, not a second implementation: its
    // defaults must construct the things production uses, or a green suite
    // would prove nothing about the shipped path.
    process.env.PLAID_CLIENT_ID ||= 'test-client-id';
    process.env.PLAID_SECRET ||= 'test-secret';
    process.env.PLAID_ENV ||= 'sandbox';

    const repo = realAnalysisDeps.createPlaidRepository();
    expect(typeof repo.getBudgetAccountLinks).toBe('function');
    expect(typeof repo.getAccountsByItemId).toBe('function');

    const syncRepo = realAnalysisDeps.createPlaidSyncRepository();
    expect(typeof syncRepo.getSyncedTransactionsByAccountIdsSince).toBe(
      'function',
    );

    const client = await realAnalysisDeps.createPlaidClient();
    expect(typeof client.syncTransactions).toBe('function');
    expect(typeof client.getRecurringTransactions).toBe('function');
  });

  it('drives the item window through the shared storage-before-cursor write', async () => {
    wireAnalysisDeps({});

    const result = await syncPlaidDataForAnalysis(
      'user-1',
      'budget-1',
      'corr-1',
    );

    expect(ops()).toEqual([
      'transaction:begin',
      'storeSyncedTransactions',
      'updateSyncedTransactions',
      'removeSyncedTransactions',
      'updateItemCursor',
      'transaction:commit',
    ]);
    expect(result?.syncStatus.transactionSyncSucceededForAllItems).toBe(true);
    expect(result?.syncStatus.recurringSyncSucceededForAllItems).toBe(true);
  });

  it('reads stored rows over the shared first-occurrence window (R004)', async () => {
    // One constant for the read window and the "seen once in the last N
    // days" copy, so the list can never cover a different span than it says.
    let since: Date | null = null;
    wireAnalysisDeps({ onReadSince: (d) => (since = d) });
    const before = Date.now();
    await syncPlaidDataForAnalysis('user-1', 'budget-1', 'corr-1');
    const windowMs = FIRST_OCCURRENCE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const read = (since as Date | null)?.getTime() ?? 0;
    expect(read).toBeGreaterThanOrEqual(before - windowMs);
    expect(read).toBeLessThanOrEqual(Date.now() - windowMs);
  });

  it('passes each stored row through with its identity, Plaid id, stream and account name (R004)', async () => {
    const storedRow = (overrides: Record<string, unknown>) => ({
      id: 'row',
      plaid_account_id: 'db-linked',
      plaid_transaction_id: 'plaid-tx-9',
      date: new Date('2026-09-01T00:00:00Z'),
      description: 'Zelle payment to JOHN SMITH Conf# 1',
      amount: -50000,
      hash: 'h',
      synced_at: new Date(),
      stream_id: null,
      merchant_name: null,
      counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      payment_payee: 'JOHN SMITH',
      payment_payer: null,
      category_primary: 'TRANSFER_OUT',
      identity_captured: true,
      ...overrides,
    });
    wireAnalysisDeps({
      storedRows: [
        storedRow({}),
        // Pre-migration: identity unknown, counterparties NULL in storage.
        storedRow({
          plaid_transaction_id: 'plaid-tx-old',
          stream_id: 'stream-7',
          counterparties: null,
          payment_payee: null,
          category_primary: null,
          identity_captured: false,
        }),
        // Malformed jsonb (a string scalar, a bad entry) narrows, not throws.
        storedRow({
          plaid_transaction_id: 'plaid-tx-bad-json',
          counterparties: '[{"name":"Zelle"}]',
        }),
        storedRow({
          plaid_transaction_id: 'plaid-tx-bad-entry',
          counterparties: [
            null,
            { name: 'Zelle' },
            { name: 'Zelle', type: 'payment_app' },
          ],
        }),
        // An account this budget does not link is left out.
        storedRow({
          plaid_account_id: 'db-other-budget',
          plaid_transaction_id: 'plaid-tx-foreign',
        }),
      ],
    });

    const result = await syncPlaidDataForAnalysis(
      'user-1',
      'budget-1',
      'corr-1',
    );

    expect(result?.recentTransactions).toEqual([
      {
        budgetAccountId: 'budget-account-1',
        accountName: 'Everyday Checking',
        plaidTransactionId: 'plaid-tx-9',
        streamId: null,
        date: new Date('2026-09-01T00:00:00Z'),
        description: 'Zelle payment to JOHN SMITH Conf# 1',
        amount: -50000,
        merchantName: null,
        counterparties: [{ name: 'Zelle', type: 'payment_app' }],
        paymentPayee: 'JOHN SMITH',
        paymentPayer: null,
        categoryPrimary: 'TRANSFER_OUT',
        identityCaptured: true,
      },
      expect.objectContaining({
        plaidTransactionId: 'plaid-tx-old',
        streamId: 'stream-7',
        counterparties: [],
        identityCaptured: false,
      }),
      expect.objectContaining({
        plaidTransactionId: 'plaid-tx-bad-json',
        counterparties: [],
      }),
      expect.objectContaining({
        plaidTransactionId: 'plaid-tx-bad-entry',
        counterparties: [{ name: 'Zelle', type: 'payment_app' }],
      }),
    ]);
  });

  it('reports a failed transaction sync in syncStatus and still runs the streams leg', async () => {
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    let streamsFetched = false;
    try {
      wireAnalysisDeps({
        syncTransactions: async () => {
          throw new Error('Plaid 500');
        },
      });
      const client = await plaidAnalysisDeps.createPlaidClient();
      plaidAnalysisDeps.createPlaidClient = async () => ({
        ...client,
        getRecurringTransactions: async () => {
          streamsFetched = true;
          return { inflowStreams: [], outflowStreams: [] };
        },
      });

      const result = await syncPlaidDataForAnalysis(
        'user-1',
        'budget-1',
        'corr-1',
      );

      expect(result?.syncStatus.transactionSyncSucceededForAllItems).toBe(
        false,
      );
      expect(result?.syncStatus.recurringSyncSucceededForAllItems).toBe(true);
      expect(streamsFetched).toBe(true);
      expect(calls).toEqual([]);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
