import {
  describe,
  test,
  expect,
  beforeEach,
  afterEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';

// Ordered call log proving the commit-before-publish invariant. Declared
// before the module mocks below close over it.
let callLog: string[] = [];
let publishedEvents: Array<{ channel: string; event: DataChangeEvent }> = [];

// Generic tagged-template sql fake for incidental queries (e.g. publishEvent's
// isPublicBudget check); every query resolves to no rows.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockTx = ((..._args: unknown[]) => Promise.resolve([])) as any;

// db/config and services/redis must be replaced via mock.module (not spyOn):
// other test files in the aggregate run already mock.module these paths, and
// module-registry replacement is the only interception that reliably reaches
// base.repository's bindings regardless of file order.
mock.module('../../db/config', () => ({
  transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
    const result = await cb(mockTx);
    callLog.push('commit');
    return result;
  },
  sql: mockTx,
  checkConnection: async () => true,
  closeConnection: async () => undefined,
}));

mock.module('../../services/redis', () => ({
  RedisService: class {},
  redisService: {
    publish: async (channel: string, event: unknown) => {
      callLog.push('publish');
      publishedEvents.push({ channel, event: event as DataChangeEvent });
    },
    getPublisher: () => ({
      get: async () => null,
      set: async () => 'OK',
      setex: async () => 'OK',
      del: async () => 1,
      mget: async () => [],
      eval: async () => null,
    }),
  },
}));

const { ItemEventChangeRepository } = await import(
  '../../repositories/item-event-change.repository'
);
const { HistoryRepository } = await import(
  '../../repositories/history.repository'
);
const { BudgetRepository } = await import(
  '../../repositories/budget.repository'
);
const { ItemRepository } = await import('../../repositories/item.repository');
const { TransactionRepository } = await import(
  '../../repositories/transaction.repository'
);
const { AccountRepository } = await import(
  '../../repositories/account.repository'
);
const { AtomicOperations } = await import('../AtomicOperations');
type DataChangeEvent = import('../../types/events').DataChangeEvent;

/**
 * SSE event threading coverage for AtomicOperations (plan item 1.5).
 *
 * Previously these flows created child repositories with a transactionClient
 * but NO eventQueue and NO firebaseUid: composite events published
 * mid-transaction (phantom events if the transaction rolled back) and were
 * routed by pgUserId, which matches no SSE connection. They now run through
 * BaseRepository.withTransaction, so events queue during the transaction,
 * flush to Redis only after commit, and carry the Firebase UID.
 */

const PG_USER_ID = '11111111-1111-1111-1111-111111111111';
const BUDGET_ID = '22222222-2222-2222-2222-222222222222';
const ITEM_ID = '33333333-3333-3333-3333-333333333333';
const FIREBASE_UID = 'firebase-uid-abc';
const CORRELATION_ID = 'corr-resolve-1';

const FAKE_CHANGE_ROW = {
  id: 'change-1',
  budget_id: BUDGET_ID,
  item_id: ITEM_ID,
  position: 3,
  name: 'Rent',
  item_name: 'Rent',
  description: null,
  item_description: null,
  pay_on_date: new Date('2026-06-01T12:00:00Z'),
  amount: 100,
  budgeted_amount: 100,
  account_id: null,
  account_name: null,
  category_id: null,
  category_type: 'expense',
  category_name: null,
  icon_name: null,
  transactions: null,
  schedule_id: null,
};

let capturedHistoryRepoContext: {
  firebaseUid?: string;
  hasEventQueue: boolean;
} | null;

const findChangeSpy = spyOn(
  ItemEventChangeRepository.prototype,
  'findChangeWithItemDataRaw',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
).mockResolvedValue(FAKE_CHANGE_ROW as any);

const createHistorySpy = spyOn(
  HistoryRepository.prototype,
  'createHistoryEntry',
).mockImplementation(async function (this: unknown) {
  // Capture the repository context AtomicOperations constructed, then publish
  // through the REAL publishEvent so queueing/metadata behavior is exercised.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const repo = this as any;
  capturedHistoryRepoContext = {
    firebaseUid: repo.firebaseUid,
    hasEventQueue: Array.isArray(repo.eventQueue),
  };
  callLog.push('createHistoryEntry');
  await repo.publishEvent({
    eventType: 'composite',
    operation: 'updated',
    userId: repo.firebaseUid,
    budgetId: BUDGET_ID,
    timestamp: new Date().toISOString(),
  });
  return 'history-1';
});

const createForRestoreSpy = spyOn(
  BudgetRepository.prototype,
  'createForRestore',
).mockResolvedValue('budget-restored-1');

const updateTotalsSpy = spyOn(
  BudgetRepository.prototype,
  'updateTotals',
).mockResolvedValue(undefined);

afterAll(() => {
  // Prototype spies leak into other test files in the same process. The
  // mock.module replacements above are intentionally NOT restored, matching
  // the other aggregate-run test files that mock the same paths.
  findChangeSpy.mockRestore();
  createHistorySpy.mockRestore();
  createForRestoreSpy.mockRestore();
  updateTotalsSpy.mockRestore();
});

beforeEach(() => {
  callLog = [];
  publishedEvents = [];
  capturedHistoryRepoContext = null;
  findChangeSpy.mockClear();
  createHistorySpy.mockClear();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  findChangeSpy.mockResolvedValue(FAKE_CHANGE_ROW as any);
  createHistorySpy.mockImplementation(async function (this: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const repo = this as any;
    capturedHistoryRepoContext = {
      firebaseUid: repo.firebaseUid,
      hasEventQueue: Array.isArray(repo.eventQueue),
    };
    callLog.push('createHistoryEntry');
    await repo.publishEvent({
      eventType: 'composite',
      operation: 'updated',
      userId: repo.firebaseUid,
      budgetId: BUDGET_ID,
      timestamp: new Date().toISOString(),
    });
    return 'history-1';
  });
});

describe('AtomicOperations.resolveItemEvent SSE threading', () => {
  test('publishes the history event AFTER commit, with firebaseUid and correlationId threaded', async () => {
    const ops = new AtomicOperations();
    const result = await ops.resolveItemEvent(
      PG_USER_ID,
      BUDGET_ID,
      ITEM_ID,
      3,
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(true);
    expect(publishedEvents).toHaveLength(1);

    // The whole point of the change: the publish happens after the commit
    expect(callLog).toEqual(['createHistoryEntry', 'commit', 'publish']);

    // Child repository received the full SSE routing context
    expect(capturedHistoryRepoContext).toEqual({
      firebaseUid: FIREBASE_UID,
      hasEventQueue: true,
    });

    // Real publishEvent ran: correlationId attached, ack metadata generated
    const { channel, event } = publishedEvents[0];
    expect(channel).toBe('data-changes');
    expect(event.correlationId).toBe(CORRELATION_ID);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((event as any).metadata?.eventId).toBeDefined();
    expect(event.userId).toBe(FIREBASE_UID);
  });

  test('publishes NOTHING when the transaction rolls back', async () => {
    createHistorySpy.mockImplementation(async () => {
      callLog.push('createHistoryEntry');
      throw new Error('constraint violation');
    });

    const ops = new AtomicOperations();
    const result = await ops.resolveItemEvent(
      PG_USER_ID,
      BUDGET_ID,
      ITEM_ID,
      3,
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('constraint violation');
    // No commit, no publish: the queued event died with the transaction
    expect(callLog).toEqual(['createHistoryEntry']);
    expect(publishedEvents).toHaveLength(0);
  });

  test('publishes nothing when the change record is missing', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    findChangeSpy.mockResolvedValue(null as any);

    const ops = new AtomicOperations();
    const result = await ops.resolveItemEvent(
      PG_USER_ID,
      BUDGET_ID,
      ITEM_ID,
      3,
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('Change record not found');
    expect(publishedEvents).toHaveLength(0);
  });
});

describe('AtomicOperations.bulkRestore SSE threading', () => {
  const EMPTY_RESTORE_DATA = {
    budget: { nm: 'Restored Budget' },
    accounts: [],
    categories: [],
    items: [],
  };

  test('publishes the composite event AFTER commit, routed by firebaseUid', async () => {
    const ops = new AtomicOperations();
    const result = await ops.bulkRestore(
      PG_USER_ID,
      EMPTY_RESTORE_DATA,
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(true);
    expect(result.budgetId).toBe('budget-restored-1');
    expect(publishedEvents).toHaveLength(1);
    expect(callLog).toEqual(['commit', 'publish']);

    const { event } = publishedEvents[0];
    // Routing previously used pgUserId, which matches no SSE connection
    expect(event.userId).toBe(FIREBASE_UID);
    expect(event.operation).toBe('created');
    expect(event.correlationId).toBe(CORRELATION_ID);
  });

  test('publishes NOTHING when restore fails inside the transaction', async () => {
    createForRestoreSpy.mockRejectedValueOnce(new Error('disk full'));

    const ops = new AtomicOperations();
    const result = await ops.bulkRestore(
      PG_USER_ID,
      EMPTY_RESTORE_DATA,
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe('disk full');
    expect(publishedEvents).toHaveLength(0);
  });
});

/**
 * bulkResolveTransactions stamps the per-transaction balance_applied flag (slice
 * 3c / D8): a receipt-posted row records whether its bank-balance impact moved at
 * apply time, so the reversal can reverse exactly the rows that moved it. This
 * drives the real engine over mocked repositories (the existing db/config + redis
 * mocks) up to the batch INSERT and asserts the flag bulkInsert receives. Item is
 * tracking-but-below-budget so the event is NOT resolved (no createHistoryEntry).
 */
describe('AtomicOperations.bulkResolveTransactions balance_applied stamp', () => {
  const SCHEDULE_ID = '55555555-5555-4555-8555-555555555555';
  const RECEIPT_ID = '66666666-6666-4666-8666-666666666666';
  const TRACKING_ITEM = {
    id: ITEM_ID,
    name: 'Groceries',
    account_id: '77777777-7777-4777-8777-777777777777',
    category_id: '88888888-8888-4888-8888-888888888888',
    transfer_to_account_id: null,
    track_actuals: true, // tracking; below budget below -> not resolved
    account_name: 'Checking',
    category_name: 'Groceries',
    category_type: 'expense',
    icon_name: null,
    description: null,
  };

  // Holds the transactionsToInsert array bulkInsert received, for assertions.
  let lastBulkInsertRows: Array<{
    receiptId?: string | null;
    balanceApplied?: boolean | null;
  }> = [];
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    lastBulkInsertRows = [];
    const add = <T extends { mockRestore: () => void }>(s: T): T => {
      spies.push(s);
      return s;
    };
    // Data fetch returns one tracking item, no change record, budget 20000.
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'findChangesWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'bulkCreateMinimal',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'findByItemPositions',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        ItemRepository.prototype,
        'findByIdsWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([TRACKING_ITEM] as any),
    );
    add(
      spyOn(
        ItemRepository.prototype,
        'findScheduleAmountsByItemIds',
      ).mockResolvedValue(new Map([[ITEM_ID, 20000]])),
    );
    add(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      spyOn(ItemRepository.prototype, 'findById').mockResolvedValue(
        null as any,
      ),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'findExistingHashes',
      ).mockResolvedValue(new Set<string>()),
    );
    add(
      spyOn(TransactionRepository.prototype, 'bulkInsert').mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async (_u: string, _b: string, rows: any) => {
          lastBulkInsertRows = rows;
          return rows.map(
            (r: { itemId: string; amount: number }, i: number) => ({
              id: `tx-${i}`,
              itemId: r.itemId,
              amount: r.amount,
            }),
          );
        },
      ),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'bulkInsertHashes',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'getSumsByItemPositions',
      ).mockResolvedValue(new Map<string, number>()),
    );
    add(
      spyOn(
        AccountRepository.prototype,
        'applyTransactionBalanceImpact',
      ).mockResolvedValue({ affectedAccountIds: [], balanceChanges: [] }),
    );
  });

  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  const receiptMatch = (overrides?: {
    hash?: string;
    receiptId?: string | null;
  }) => ({
    itemId: ITEM_ID,
    scheduleId: SCHEDULE_ID,
    eventPos: 5,
    eventDueDate: '2026-06-10',
    isTracking: true,
    transaction: {
      amount: 760,
      date: '2026-06-10',
      description: 'Walmart',
      hash: overrides?.hash ?? 'recptbalflag0001',
      source: 'manual',
      receiptId:
        overrides && 'receiptId' in overrides
          ? overrides.receiptId
          : RECEIPT_ID,
    },
    matchReason: 'receipt-itemized',
    confidence: 1,
  });

  test('a cash receipt posting is stamped balance_applied=true (skipBalanceImpact off)', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [receiptMatch()],
      CORRELATION_ID,
      FIREBASE_UID,
      // no options -> balance impact applied
    );
    expect(result.success).toBe(true);
    expect(result.transactionsAddedCount).toBe(1);
    expect(lastBulkInsertRows).toHaveLength(1);
    expect(lastBulkInsertRows[0].receiptId).toBe(RECEIPT_ID);
    expect(lastBulkInsertRows[0].balanceApplied).toBe(true);
  });

  test('a bank-matched receipt posting is stamped balance_applied=false (skipBalanceImpact on)', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [receiptMatch({ hash: 'recptbalflag0002' })],
      CORRELATION_ID,
      FIREBASE_UID,
      { skipBalanceImpact: true },
    );
    expect(result.success).toBe(true);
    expect(lastBulkInsertRows[0].balanceApplied).toBe(false);
  });

  test('a non-receipt posting leaves balance_applied null', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [receiptMatch({ hash: 'recptbalflag0003', receiptId: null })],
      CORRELATION_ID,
      FIREBASE_UID,
    );
    expect(result.success).toBe(true);
    expect(lastBulkInsertRows[0].receiptId).toBeNull();
    expect(lastBulkInsertRows[0].balanceApplied).toBeNull();
  });
});

/**
 * Slice 7b / D9: bulkResolveTransactions surfaces the server-authoritative
 * per-account before/after on the composite SSE payload (`data.balanceChanges`)
 * plus the `data.source` tag, so the mobile balance-toast hook shows the true net
 * (never a client prediction) and can attribute the change. This drives the real
 * engine over the same mocked repositories; the item is tracking-but-below-budget
 * so a transaction is added (composite published) without resolving the event.
 */
describe('AtomicOperations.bulkResolveTransactions balance-change signal', () => {
  const SCHEDULE_ID = '55555555-5555-4555-8555-555555555555';
  const ACCOUNT_ID = '77777777-7777-4777-8777-777777777777';
  const TRACKING_ITEM = {
    id: ITEM_ID,
    name: 'Groceries',
    account_id: ACCOUNT_ID,
    category_id: '88888888-8888-4888-8888-888888888888',
    transfer_to_account_id: null,
    track_actuals: true, // tracking; below budget below -> not resolved
    account_name: 'Checking',
    category_name: 'Groceries',
    category_type: 'expense',
    icon_name: null,
    description: null,
  };

  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    const add = <T extends { mockRestore: () => void }>(s: T): T => {
      spies.push(s);
      return s;
    };
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'findChangesWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'bulkCreateMinimal',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        ItemEventChangeRepository.prototype,
        'findByItemPositions',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        ItemRepository.prototype,
        'findByIdsWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([TRACKING_ITEM] as any),
    );
    add(
      spyOn(
        ItemRepository.prototype,
        'findScheduleAmountsByItemIds',
      ).mockResolvedValue(new Map([[ITEM_ID, 20000]])),
    );
    add(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      spyOn(ItemRepository.prototype, 'findById').mockResolvedValue(
        null as any,
      ),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'findExistingHashes',
      ).mockResolvedValue(new Set<string>()),
    );
    add(
      spyOn(TransactionRepository.prototype, 'bulkInsert').mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        async (_u: string, _b: string, rows: any) =>
          rows.map((r: { itemId: string; amount: number }, i: number) => ({
            id: `tx-${i}`,
            itemId: r.itemId,
            amount: r.amount,
          })),
      ),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'bulkInsertHashes',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        TransactionRepository.prototype,
        'getSumsByItemPositions',
      ).mockResolvedValue(new Map<string, number>()),
    );
    add(
      spyOn(
        AccountRepository.prototype,
        'applyTransactionBalanceImpact',
      ).mockResolvedValue({
        affectedAccountIds: [ACCOUNT_ID],
        balanceChanges: [
          { accountId: ACCOUNT_ID, before: 100000, after: 99240 },
        ],
      }),
    );
  });

  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  const match = () => ({
    itemId: ITEM_ID,
    scheduleId: SCHEDULE_ID,
    eventPos: 5,
    eventDueDate: '2026-06-10',
    isTracking: true,
    transaction: {
      amount: 760,
      date: '2026-06-10',
      description: 'Walmart',
      hash: 'd9balancesig0001',
      source: 'manual',
      receiptId: null,
    },
    matchReason: 'receipt-itemized',
    confidence: 1,
  });

  const compositeEvent = () => {
    const found = publishedEvents.find(
      (p) =>
        p.channel === 'data-changes' &&
        (p.event as { eventType?: string }).eventType === 'composite',
    );
    return found?.event as unknown as {
      correlationId?: string;
      data: {
        balanceChanges?: Array<{
          accountId: string;
          before: number;
          after: number;
        }>;
        source?: string;
      };
    };
  };

  test('the composite event carries per-account before/after and the source tag', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [match()],
      CORRELATION_ID,
      FIREBASE_UID,
      { balanceSource: 'receipt' },
    );
    expect(result.success).toBe(true);

    const event = compositeEvent();
    expect(event).toBeDefined();
    expect(event.data.balanceChanges).toEqual([
      { accountId: ACCOUNT_ID, before: 100000, after: 99240 },
    ]);
    expect(event.data.source).toBe('receipt');
    // Own-action filter: correlationId rides on the event itself.
    expect(event.correlationId).toBe(CORRELATION_ID);
  });

  test('source defaults to "transaction" when no balanceSource is passed', async () => {
    await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [match()],
      CORRELATION_ID,
      FIREBASE_UID,
    );
    expect(compositeEvent().data.source).toBe('transaction');
  });
});
