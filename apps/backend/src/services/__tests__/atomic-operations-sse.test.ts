import {
  describe,
  test,
  expect,
  beforeEach,
  afterEach,
  afterAll,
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
// isPublicBudget check); every query resolves to no rows except the bulk
// composite's post-resolve history fetch, which returns the canned row below
// (set by the resolve-path test).
let compositeHistoryRows: unknown[] = [];
const mockTx = ((...args: unknown[]) => {
  const strings = args[0] as readonly string[] | undefined;
  const q = Array.isArray(strings) ? strings.join(' ') : '';
  if (/FROM history h/.test(q)) return Promise.resolve(compositeHistoryRows);
  return Promise.resolve([]);
}) as never;

// Interception is by spyOn on shared OBJECTS, never mock.module: bun's
// mock.module cannot rebind a module that another file already initialized,
// so whether a module-level mock attaches depends on file load order (D-035).
// BaseRepository.withTransaction is a static method and redisService is a
// singleton, so patching the object property is seen by every holder of the
// reference at CALL time, in any load order. The fake withTransaction mirrors
// the real one exactly (event queue threaded through txOptions, queued events
// flushed AFTER the commit log entry) with mockTx standing in for the sql
// transaction client.
import { BaseRepository } from '../../repositories/base.repository';
import { redisService } from '../../services/redis';
import type { RepositoryOptions } from '../../repositories/base.repository';

const publishSpy = spyOn(redisService, 'publish').mockImplementation(
  async (channel: string, event: unknown) => {
    callLog.push('publish');
    publishedEvents.push({ channel, event: event as DataChangeEvent });
  },
);
const redisStub = {
  get: async () => null,
  set: async () => 'OK',
  setex: async () => 'OK',
  del: async () => 1,
  mget: async () => [],
  eval: async () => null,
};
const getPublisherSpy = spyOn(redisService, 'getPublisher').mockReturnValue(
  redisStub as unknown as ReturnType<typeof redisService.getPublisher>,
);
const withTransactionSpy = spyOn(
  BaseRepository,
  'withTransaction',
).mockImplementation(async (callback, options) => {
  const eventQueue: import('../../types/events').DataChangeEvent[] = [];
  const txOptions: RepositoryOptions = {
    ...options,
    transactionClient: mockTx,
    eventQueue,
  };
  const result = await callback(mockTx, txOptions);
  callLog.push('commit');
  for (const event of eventQueue) {
    await redisService.publish('data-changes', event);
  }
  return result;
});

const { FlowEventChangeRepository } = await import(
  '../../repositories/flow-event-change.repository'
);
const { HistoryRepository } = await import(
  '../../repositories/history.repository'
);
const { BudgetRepository } = await import(
  '../../repositories/budget.repository'
);
const { FlowRepository } = await import('../../repositories/flow.repository');
const { TransactionRepository } = await import(
  '../../repositories/transaction.repository'
);
const { AccountRepository } = await import(
  '../../repositories/account.repository'
);
const { AtomicOperations, atomicOperationsDeps } = await import(
  '../AtomicOperations'
);
type DataChangeEvent = import('../../types/events').DataChangeEvent;

// AtomicOperations reads its factories from atomicOperationsDeps at CALL
// time. Inject new-instance factories over the REAL classes imported above:
// the holder's load-time factory bindings can be casualties of other files'
// process-global module mocks (D-035), while the classes are real in every
// configuration, so the prototype spies below intercept deterministically
// and the un-spied methods run the real repository code.
const realAtomicDeps = { ...atomicOperationsDeps };
atomicOperationsDeps.createHistoryRepository = (options) =>
  new HistoryRepository(options);
atomicOperationsDeps.createFlowRepository = (options) =>
  new FlowRepository(options);
atomicOperationsDeps.createFlowEventChangeRepository = (options) =>
  new FlowEventChangeRepository(options);
atomicOperationsDeps.createAccountRepository = (options) =>
  new AccountRepository(options);
atomicOperationsDeps.createTransactionRepository = (options) =>
  new TransactionRepository(options);
afterAll(() => {
  Object.assign(atomicOperationsDeps, realAtomicDeps);
});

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
  flow_id: ITEM_ID,
  position: 3,
  name: 'Rent',
  flow_name: 'Rent',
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
  FlowEventChangeRepository.prototype,
  'findChangeWithFlowDataRaw',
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
  // Every spy here patches a SHARED object (repository prototypes, the
  // BaseRepository class, the redisService singleton), so all of them must be
  // restored or they leak into every later file in the process.
  findChangeSpy.mockRestore();
  createHistorySpy.mockRestore();
  createForRestoreSpy.mockRestore();
  updateTotalsSpy.mockRestore();
  withTransactionSpy.mockRestore();
  publishSpy.mockRestore();
  getPublisherSpy.mockRestore();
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

describe('AtomicOperations.resolveFlowEvent SSE threading', () => {
  test('publishes the history event AFTER commit, with firebaseUid and correlationId threaded', async () => {
    const ops = new AtomicOperations();
    const result = await ops.resolveFlowEvent(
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
    const result = await ops.resolveFlowEvent(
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
    const result = await ops.resolveFlowEvent(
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
    spans_period: true, // spans its period; below budget -> not resolved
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
    balanceDeferred?: boolean;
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
        FlowEventChangeRepository.prototype,
        'findChangesWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'bulkCreateMinimal',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'findByFlowPositions',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findByIdsWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([TRACKING_ITEM] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findScheduleAmountsByFlowIds',
      ).mockResolvedValue(new Map([[ITEM_ID, 20000]])),
    );
    add(
      spyOn(FlowRepository.prototype, 'findById').mockResolvedValue(
        null as never,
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
            (r: { flowId: string; amount: number }, i: number) => ({
              id: `tx-${i}`,
              flowId: r.flowId,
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
        'getSumsByFlowPositions',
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

  test('a deferred cash receipt is stamped applied false and deferred true', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [receiptMatch({ hash: 'recptbalflag0004' })],
      CORRELATION_ID,
      FIREBASE_UID,
      { deferBalance: true, skipResolve: true },
    );
    expect(result.success).toBe(true);
    expect(result.resolvedCount).toBe(0);
    expect(lastBulkInsertRows[0].balanceApplied).toBe(false);
    expect(lastBulkInsertRows[0].balanceDeferred).toBe(true);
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
    spans_period: true, // spans its period; below budget -> not resolved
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
        FlowEventChangeRepository.prototype,
        'findChangesWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'bulkCreateMinimal',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'findByFlowPositions',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findByIdsWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([TRACKING_ITEM] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findScheduleAmountsByFlowIds',
      ).mockResolvedValue(new Map([[ITEM_ID, 20000]])),
    );
    add(
      spyOn(FlowRepository.prototype, 'findById').mockResolvedValue(
        null as never,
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
          rows.map((r: { flowId: string; amount: number }, i: number) => ({
            id: `tx-${i}`,
            flowId: r.flowId,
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
        'getSumsByFlowPositions',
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

/**
 * Slice 6.1: the bulk-resolve engine's DB mirrors renamed with migration 107.
 * This drives the full RESOLUTION path over the mocked repositories: the
 * change map keys off the renamed `flow_id` row field, the history payload is
 * built from the flow row, and the composite SSE's history records carry the
 * renamed `flowId` wire key read from `history.flow_id`.
 */
describe('AtomicOperations.bulkResolveTransactions resolution path (flow_id mirrors)', () => {
  const SCHEDULE_ID = '55555555-5555-4555-8555-555555555555';
  const CHANGE_ID = '66666666-6666-4666-8666-666666666666';
  const TRACKING_ITEM = {
    id: ITEM_ID,
    name: 'Groceries',
    account_id: '77777777-7777-4777-8777-777777777777',
    category_id: '88888888-8888-4888-8888-888888888888',
    transfer_to_account_id: null,
    spans_period: true,
    account_name: 'Checking',
    category_name: 'Groceries',
    category_type: 'expense',
    icon_name: null,
    description: null,
  };

  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    publishedEvents = [];
    compositeHistoryRows = [
      {
        id: 'hist-1',
        sts: 'R',
        dt: new Date('2026-06-10T12:00:00Z'),
        flowId: ITEM_ID,
        pos: 5,
        due: new Date('2026-06-10T12:00:00Z'),
        nm: 'Groceries',
        des: null,
        amt: '760',
        bgtAmt: '500',
        pd: null,
        actId: TRACKING_ITEM.account_id,
        actNm: 'Checking',
        catId: TRACKING_ITEM.category_id,
        catTyp: 'E',
        catNm: 'Groceries',
        icn: null,
      },
    ];
    const add = <T extends { mockRestore: () => void }>(x: T): T => {
      spies.push(x);
      return x;
    };
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'findChangesWithFullDetailsRaw',
      ).mockResolvedValue([
        {
          id: CHANGE_ID,
          budget_id: BUDGET_ID,
          flow_id: ITEM_ID,
          schedule_id: SCHEDULE_ID,
          position: 5,
          name: 'Groceries',
          description: null,
          category_id: TRACKING_ITEM.category_id,
          account_id: TRACKING_ITEM.account_id,
          transfer_to_account_id: null,
          sort_order: null,
          amount: 500,
          status: 'P',
          pay_on_date: null,
          paid_date: null,
          in_history: false,
          flow_name: 'Groceries',
          flow_description: null,
          account_hash: null,
          category_hash: null,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any,
      ]),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'bulkCreateMinimal',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue(undefined as any),
    );
    add(
      spyOn(
        FlowEventChangeRepository.prototype,
        'findByFlowPositions',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findByIdsWithFullDetailsRaw',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue([TRACKING_ITEM] as any),
    );
    add(
      spyOn(
        FlowRepository.prototype,
        'findScheduleAmountsByFlowIds',
      ).mockResolvedValue(new Map([[ITEM_ID, 500]])),
    );
    add(
      spyOn(FlowRepository.prototype, 'findById').mockResolvedValue(
        null as never,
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
          rows.map((r: { flowId: string; amount: number }, i: number) => ({
            id: `tx-${i}`,
            flowId: r.flowId,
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
        'getSumsByFlowPositions',
      ).mockResolvedValue(new Map([[`${ITEM_ID}|5`, 760]])),
    );
    add(
      spyOn(
        AccountRepository.prototype,
        'applyTransactionBalanceImpact',
      ).mockResolvedValue({ affectedAccountIds: [], balanceChanges: [] }),
    );
    add(
      spyOn(
        HistoryRepository.prototype,
        'createHistoryEntry',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ).mockResolvedValue('hist-1' as any),
    );
  });

  afterEach(() => {
    compositeHistoryRows = [];
    for (const x of spies.splice(0)) x.mockRestore();
  });

  test('resolves a tracked event over budget and publishes history records keyed by flowId', async () => {
    const result = await new AtomicOperations().bulkResolveTransactions(
      PG_USER_ID,
      BUDGET_ID,
      [
        {
          itemId: ITEM_ID,
          scheduleId: SCHEDULE_ID,
          eventPos: 5,
          eventDueDate: '2026-06-10',
          transaction: {
            amount: 760,
            date: '2026-06-10',
            description: 'Walmart',
            hash: 'resolvehash00001',
            source: 'manual',
          },
          matchReason: 'test',
          confidence: 1,
        },
      ],
      CORRELATION_ID,
      FIREBASE_UID,
    );

    expect(result.success).toBe(true);
    expect(result.resolvedCount).toBe(1);
    expect(result.failedCount).toBe(0);

    // The composite SSE carries the resolved history record under the renamed
    // flowId wire key (read from history.flow_id).
    const composite = publishedEvents
      .map((p) => p.event)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .find((e: any) => e.eventType === 'composite') as any;
    expect(composite).toBeDefined();
    expect(composite.data.history).toHaveLength(1);
    expect(composite.data.history[0].flowId).toBe(ITEM_ID);
    expect(composite.data.history[0].nm).toBe('Groceries');
  });
});
