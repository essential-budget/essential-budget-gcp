import {
  describe,
  test,
  expect,
  beforeEach,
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
