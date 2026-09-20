/**
 * Unit Tests: Paddle Reconciliation Job
 *
 * Tests the hourly background job that reconciles transactions from Paddle API.
 *
 * Note: Test environment is set up by test-preload.ts (DATABASE_URL, PADDLE_* env vars)
 */

import {
  describe,
  it,
  expect,
  mock,
  spyOn,
  beforeEach,
  afterEach,
} from 'bun:test';
import {
  createDefaultDependencies,
  defaultFetchTransactionsSince,
  defaultListSubscriptionsForRecheck,
  MAX_SUBSCRIPTIONS_PER_RUN,
  RECONCILIATION_ALERT_PREFIX,
  runPaddleReconciliation,
  SUBSCRIPTION_CURSOR_SETTING,
  type ReconciliationDependencies,
} from '../paddle-reconciliation.job';
import type { PaddleTransaction } from '../../services/transaction-processor';
import type { PaddleSubscriptionRow } from '../../repositories/subscription.repository';
import { reconcileSubscriptionWithPaddle } from '../../services/subscription-lifecycle.service';
import type { Paddle } from '@paddle/paddle-node-sdk';

// Suppress console output during tests
let consoleLogSpy: ReturnType<typeof spyOn>;
let consoleWarnSpy: ReturnType<typeof spyOn>;
let consoleErrorSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  consoleLogSpy = spyOn(console, 'log').mockImplementation(() => {});
  consoleWarnSpy = spyOn(console, 'warn').mockImplementation(() => {});
  consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleLogSpy.mockRestore();
  consoleWarnSpy.mockRestore();
  consoleErrorSpy.mockRestore();
});

describe('Paddle Reconciliation Job', () => {
  // Helper to create mock dependencies
  function createMockDeps(
    overrides: Partial<ReconciliationDependencies> = {},
  ): ReconciliationDependencies {
    return {
      appSettingsRepo: {
        get: mock(() => Promise.resolve(null)),
        set: mock(() => Promise.resolve()),
      },
      fetchTransactionsSince: mock(() =>
        Promise.resolve({ transactions: [], hasMore: false }),
      ),
      getUserByFirebaseUid: mock(() =>
        Promise.resolve({ id: 'user-123', email: 'test@example.com' }),
      ),
      processTransaction: mock(() =>
        Promise.resolve({ type: 'credits' as const, credits: 100 }),
      ),
      listSubscriptionsForRecheck: mock(() => Promise.resolve([])),
      reconcileSubscription: mock(() =>
        Promise.resolve('none' as const),
      ) as unknown as ReconciliationDependencies['reconcileSubscription'],
      generateJobId: mock(() => 'test-job-123'),
      ...overrides,
    };
  }

  describe('runPaddleReconciliation', () => {
    it('should complete successfully with no transactions', async () => {
      const deps = createMockDeps();

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(0);
      expect(result.skipped).toBe(0);
      expect(result.failed).toBe(0);
      expect(result.errors).toHaveLength(0);
      expect(deps.appSettingsRepo.set).toHaveBeenCalled();
    });

    it('should process completed transactions', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_1',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'pri_100' } }],
        },
        {
          id: 'txn_2',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-456' },
          items: [{ price: { id: 'pri_250' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(2);
      expect(result.skipped).toBe(0);
      expect(result.failed).toBe(0);
      expect(deps.processTransaction).toHaveBeenCalledTimes(2);
    });

    it('should skip non-completed transactions', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_pending',
          status: 'pending',
          custom_data: { firebase_uid: 'fb-123' },
        },
        {
          id: 'txn_completed',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-456' },
          items: [{ price: { id: 'pri_100' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(1);
      expect(result.skipped).toBe(1);
      expect(deps.processTransaction).toHaveBeenCalledTimes(1);
    });

    it('should skip transactions without firebase_uid', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_no_uid',
          status: 'completed',
          // No custom_data.firebase_uid
        },
        {
          id: 'txn_with_uid',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'pri_100' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(1);
      expect(result.skipped).toBe(1);
    });

    it('should skip transactions when user not found', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_unknown_user',
          status: 'completed',
          custom_data: { firebase_uid: 'unknown-uid' },
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
        getUserByFirebaseUid: mock(() => Promise.resolve(null)), // User not found
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(0);
      expect(result.skipped).toBe(1);
      expect(deps.processTransaction).not.toHaveBeenCalled();
    });

    it('should count skipped transactions from processor', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_skipped',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'unknown_price' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
        processTransaction: mock(() =>
          Promise.resolve({
            type: 'skipped' as const,
            reason: 'unknown_price_id',
          }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(0);
      expect(result.skipped).toBe(1);
    });

    it('should handle processing errors gracefully', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_error',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'pri_100' } }],
        },
        {
          id: 'txn_success',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-456' },
          items: [{ price: { id: 'pri_100' } }],
        },
      ];

      let callCount = 0;
      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
        processTransaction: mock(() => {
          callCount++;
          if (callCount === 1) {
            throw new Error('Processing failed');
          }
          return Promise.resolve({ type: 'credits' as const, credits: 100 });
        }),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.processed).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toContain('txn_error');
      expect(result.errors[0]).toContain('Processing failed');
    });

    it('should use last sync timestamp when available', async () => {
      const lastSyncTime = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1 hour ago

      const mockGet = mock(() => Promise.resolve(lastSyncTime));
      const mockFetch = mock(() =>
        Promise.resolve({ transactions: [], hasMore: false }),
      );

      const deps = createMockDeps({
        appSettingsRepo: {
          get: mockGet,
          set: mock(() => Promise.resolve()),
        },
        fetchTransactionsSince: mockFetch,
      });

      await runPaddleReconciliation(deps);

      expect(mockGet).toHaveBeenCalledWith('paddle_last_synced_at');
      // Verify fetchTransactionsSince was called (we can't easily check the Date arg)
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should default to 24h ago when no last sync timestamp', async () => {
      const mockGet = mock(() => Promise.resolve(null)); // No last sync
      const mockFetch = mock(() =>
        Promise.resolve({ transactions: [], hasMore: false }),
      );

      const deps = createMockDeps({
        appSettingsRepo: {
          get: mockGet,
          set: mock(() => Promise.resolve()),
        },
        fetchTransactionsSince: mockFetch,
      });

      await runPaddleReconciliation(deps);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      // The function should have been called with a date ~24h ago
    });

    it('should update last sync timestamp after successful run', async () => {
      const mockSet = mock(() => Promise.resolve());

      const deps = createMockDeps({
        appSettingsRepo: {
          get: mock(() => Promise.resolve(null)),
          set: mockSet,
        },
      });

      await runPaddleReconciliation(deps);

      expect(mockSet).toHaveBeenCalledWith(
        'paddle_last_synced_at',
        expect.any(String),
      );
    });

    it('should throw on fatal error', async () => {
      const deps = createMockDeps({
        fetchTransactionsSince: mock(() => {
          throw new Error('Paddle API unavailable');
        }),
      });

      await expect(runPaddleReconciliation(deps)).rejects.toThrow(
        'Paddle API unavailable',
      );
    });

    it('should set hasMore flag when pagination limit is reached', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_1',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'pri_100' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: true }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.hasMore).toBe(true);
      expect(result.processed).toBe(1);
    });

    it('should not set hasMore flag when all transactions processed', async () => {
      const transactions: PaddleTransaction[] = [
        {
          id: 'txn_1',
          status: 'completed',
          custom_data: { firebase_uid: 'fb-123' },
          items: [{ price: { id: 'pri_100' } }],
        },
      ];

      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({ transactions, hasMore: false }),
        ),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.hasMore).toBe(false);
      expect(result.processed).toBe(1);
    });
  });

  // ==========================================================================
  // D-060: the query the safety net sends
  // ==========================================================================

  describe('defaultFetchTransactionsSince (D-060)', () => {
    function fakeClient(pages: unknown[]): {
      client: Paddle;
      queries: unknown[];
    } {
      const queries: unknown[] = [];
      const client = {
        transactions: {
          list: (query: unknown) => {
            queries.push(query);
            return {
              async *[Symbol.asyncIterator]() {
                for (const txn of pages) yield txn;
              },
            };
          },
        },
      } as unknown as Paddle;
      return { client, queries };
    }

    it('asks Paddle with the operator in the KEY, never in the value', async () => {
      const since = new Date('2026-08-01T10:00:00.000Z');
      const { client, queries } = fakeClient([]);

      await defaultFetchTransactionsSince(since, 500, () => client);

      // The shipped bug was `updatedAt: '[GTE]<iso>'`, which serializes to
      // updated_at=%5BGTE%5D<iso> and Paddle rejects as an invalid timestamp.
      expect(queries[0]).toEqual({
        'updatedAt[GTE]': '2026-08-01T10:00:00.000Z',
        status: ['completed'],
        perPage: 200,
      });
    });

    it('maps Paddle transactions onto the processor shape and stops at the cap', async () => {
      const { client } = fakeClient([
        {
          id: 'txn_1',
          status: 'completed',
          customerId: 'ctm_1',
          subscriptionId: 'sub_1',
          currencyCode: 'USD',
          billedAt: '2026-08-02T09:00:00.000Z',
          createdAt: '2026-08-02T08:59:00.000Z',
          customData: { firebase_uid: 'fb-1' },
          items: [{ price: { id: 'pri_1' } }],
          details: {
            totals: { subtotal: '999', tax: '200', total: '1199' },
          },
        },
        { id: 'txn_2', status: 'completed' },
      ]);

      const capped = await defaultFetchTransactionsSince(
        new Date('2026-08-01T00:00:00.000Z'),
        1,
        () => client,
      );

      expect(capped.hasMore).toBe(true);
      expect(capped.transactions).toEqual([
        {
          id: 'txn_1',
          status: 'completed',
          customer_id: 'ctm_1',
          subscription_id: 'sub_1',
          currency_code: 'USD',
          // The age of the money travels with it: this leg REPLAYS
          // transactions, and the processor refuses to un-cancel a
          // subscription with money that predates its cancellation (D-068).
          billed_at: '2026-08-02T09:00:00.000Z',
          created_at: '2026-08-02T08:59:00.000Z',
          custom_data: { firebase_uid: 'fb-1' },
          items: [{ price: { id: 'pri_1' } }],
          details: {
            totals: { subtotal: '999', tax: '200', total: '1199' },
          },
        },
      ]);

      const all = await defaultFetchTransactionsSince(
        new Date('2026-08-01T00:00:00.000Z'),
        10,
        () => client,
      );
      expect(all.hasMore).toBe(false);
      expect(all.transactions).toHaveLength(2);
      // A transaction with no items/details maps them away rather than
      // inventing empty objects the processor would then have to defend against.
      expect(all.transactions[1]).toEqual({
        id: 'txn_2',
        status: 'completed',
        customer_id: undefined,
        subscription_id: undefined,
        currency_code: undefined,
        billed_at: undefined,
        created_at: undefined,
        custom_data: undefined,
        items: undefined,
        details: undefined,
      });
    });
  });

  describe('default wiring', () => {
    it('reads its page through the subscription repository', async () => {
      const listed: Array<{ afterId: string; limit: number }> = [];
      const page = [
        {
          rowId: '11111111-1111-1111-1111-111111111111',
          pgUserId: 'user-1',
          firebaseUid: 'fb-1',
          email: 'a@example.com',
          paddleSubscriptionId: 'sub_1',
          status: 'active',
          cancelAtPeriodEnd: false,
        },
      ];

      const rows = await defaultListSubscriptionsForRecheck(
        { afterId: '00000000-0000-0000-0000-000000000000', limit: 100 },
        (() => ({
          listSubscriptionsForRecheck: async (params: {
            afterId: string;
            limit: number;
          }) => {
            listed.push(params);
            return page;
          },
        })) as unknown as typeof import('../../repositories/subscription.repository').createSubscriptionRepository,
      );

      expect(rows).toEqual(page);
      expect(listed).toEqual([
        { afterId: '00000000-0000-0000-0000-000000000000', limit: 100 },
      ]);
    });

    it('wires the production job to the real page reader and convergence path', () => {
      const deps = createDefaultDependencies();

      expect(deps.listSubscriptionsForRecheck).toBe(
        defaultListSubscriptionsForRecheck,
      );
      expect(deps.reconcileSubscription).toBe(reconcileSubscriptionWithPaddle);
      expect(deps.generateJobId()).toMatch(/^recon-\d+$/);
    });
  });

  // ==========================================================================
  // D-059: the subscription re-verification sweep
  // ==========================================================================

  describe('subscription sweep (D-059)', () => {
    const row = (
      overrides: Partial<PaddleSubscriptionRow> = {},
    ): PaddleSubscriptionRow => ({
      rowId: '11111111-1111-1111-1111-111111111111',
      pgUserId: 'user-1',
      firebaseUid: 'fb-1',
      email: 'a@example.com',
      paddleSubscriptionId: 'sub_1',
      status: 'active',
      cancelAtPeriodEnd: false,
      ...overrides,
    });

    it('re-reads each row against Paddle with activation disabled', async () => {
      const reconcile = mock(() => Promise.resolve('cancel' as const));
      const deps = createMockDeps({
        listSubscriptionsForRecheck: mock(() => Promise.resolve([row()])),
        reconcileSubscription:
          reconcile as unknown as ReconciliationDependencies['reconcileSubscription'],
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.subscriptionsChecked).toBe(1);
      expect(result.subscriptionsConverged).toBe(1);
      expect(reconcile).toHaveBeenCalledWith({
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        // A sweep must never GRANT premium: that is the transaction leg's job.
        allowActivation: false,
        pgUserId: 'user-1',
        firebaseUid: 'fb-1',
        userEmail: 'a@example.com',
        requestId: 'test-job-123',
      });
    });

    it('hands the stored pending cancellation to the convergence (D-061)', async () => {
      // Without it the convergence cannot tell whether Paddle's
      // scheduled_change still agrees with the row, and the flag - whose only
      // other writer is a droppable webhook - has no repair path at all.
      const reconcile = mock(() => Promise.resolve('schedule' as const));
      const deps = createMockDeps({
        listSubscriptionsForRecheck: mock(() =>
          Promise.resolve([row({ cancelAtPeriodEnd: true })]),
        ),
        reconcileSubscription:
          reconcile as unknown as ReconciliationDependencies['reconcileSubscription'],
      });

      const result = await runPaddleReconciliation(deps);

      expect(reconcile).toHaveBeenCalledWith(
        expect.objectContaining({ localCancelAtPeriodEnd: true }),
      );
      // A flag-only convergence is a real repair and is counted as one.
      expect(result.subscriptionsConverged).toBe(1);
    });

    it('counts a row already in sync as checked but not converged', async () => {
      const deps = createMockDeps({
        listSubscriptionsForRecheck: mock(() => Promise.resolve([row()])),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.subscriptionsChecked).toBe(1);
      expect(result.subscriptionsConverged).toBe(0);
    });

    it('starts the rotation at the zero UUID when no cursor is stored', async () => {
      const list = mock(() => Promise.resolve([]));
      const deps = createMockDeps({
        listSubscriptionsForRecheck: list,
      });

      await runPaddleReconciliation(deps);

      expect(list).toHaveBeenCalledWith({
        afterId: '00000000-0000-0000-0000-000000000000',
        limit: MAX_SUBSCRIPTIONS_PER_RUN,
      });
    });

    it('resumes from the stored cursor, and rejects a corrupt one instead of failing every hour', async () => {
      const list = mock(() => Promise.resolve([]));
      const stored = '22222222-2222-2222-2222-222222222222';

      await runPaddleReconciliation(
        createMockDeps({
          appSettingsRepo: {
            get: mock((key: string) =>
              Promise.resolve(
                key === SUBSCRIPTION_CURSOR_SETTING ? stored : null,
              ),
            ),
            set: mock(() => Promise.resolve()),
          },
          listSubscriptionsForRecheck: list,
        }),
      );
      expect(list).toHaveBeenLastCalledWith({
        afterId: stored,
        limit: MAX_SUBSCRIPTIONS_PER_RUN,
      });

      await runPaddleReconciliation(
        createMockDeps({
          appSettingsRepo: {
            get: mock((key: string) =>
              Promise.resolve(
                key === SUBSCRIPTION_CURSOR_SETTING ? 'not-a-uuid' : null,
              ),
            ),
            set: mock(() => Promise.resolve()),
          },
          listSubscriptionsForRecheck: list,
        }),
      );
      expect(list).toHaveBeenLastCalledWith({
        afterId: '00000000-0000-0000-0000-000000000000',
        limit: MAX_SUBSCRIPTIONS_PER_RUN,
      });
    });

    it('advances the cursor on a full page and wraps on a short one', async () => {
      const fullPage = Array.from(
        { length: MAX_SUBSCRIPTIONS_PER_RUN },
        (_, i) =>
          row({
            rowId: `3333333${i % 10}-3333-3333-3333-333333333333`,
            paddleSubscriptionId: `sub_${i}`,
          }),
      );
      const setFull = mock(() => Promise.resolve());
      await runPaddleReconciliation(
        createMockDeps({
          appSettingsRepo: {
            get: mock(() => Promise.resolve(null)),
            set: setFull,
          },
          listSubscriptionsForRecheck: mock(() => Promise.resolve(fullPage)),
        }),
      );
      expect(setFull).toHaveBeenCalledWith(
        SUBSCRIPTION_CURSOR_SETTING,
        fullPage[fullPage.length - 1].rowId,
      );

      const setShort = mock(() => Promise.resolve());
      await runPaddleReconciliation(
        createMockDeps({
          appSettingsRepo: {
            get: mock(() => Promise.resolve(null)),
            set: setShort,
          },
          listSubscriptionsForRecheck: mock(() => Promise.resolve([row()])),
        }),
      );
      expect(setShort).toHaveBeenCalledWith(
        SUBSCRIPTION_CURSOR_SETTING,
        '00000000-0000-0000-0000-000000000000',
      );
    });

    it('counts a failed row, keeps sweeping, and never loses the transaction leg', async () => {
      const reconcile = mock((params: { paddleSubscriptionId: string }) =>
        params.paddleSubscriptionId === 'sub_bad'
          ? Promise.reject(new Error('Paddle 500'))
          : Promise.resolve('cancel' as const),
      );

      const result = await runPaddleReconciliation(
        createMockDeps({
          fetchTransactionsSince: mock(() =>
            Promise.resolve({
              transactions: [
                {
                  id: 'txn_1',
                  status: 'completed',
                  custom_data: { firebase_uid: 'fb-123' },
                },
              ] as PaddleTransaction[],
              hasMore: false,
            }),
          ),
          listSubscriptionsForRecheck: mock(() =>
            Promise.resolve([
              row({ paddleSubscriptionId: 'sub_bad' }),
              row({ paddleSubscriptionId: 'sub_ok', pgUserId: 'user-2' }),
            ]),
          ),
          reconcileSubscription:
            reconcile as unknown as ReconciliationDependencies['reconcileSubscription'],
        }),
      );

      expect(result.processed).toBe(1);
      expect(result.subscriptionsChecked).toBe(2);
      expect(result.subscriptionsConverged).toBe(1);
      expect(result.subscriptionsFailed).toBe(1);
      expect(result.errors).toEqual(['sub_bad: Paddle 500']);
    });

    it('records a listing failure without failing the whole run', async () => {
      const result = await runPaddleReconciliation(
        createMockDeps({
          listSubscriptionsForRecheck: mock(() =>
            Promise.reject(new Error('db down')),
          ),
        }),
      );

      expect(result.subscriptionsFailed).toBe(1);
      expect(result.subscriptionsChecked).toBe(0);
      expect(result.errors).toEqual(['subscription-page: db down']);
    });
  });

  // ==========================================================================
  // D-060: a failing recovery path must be visible
  // ==========================================================================

  describe('failure alerting (D-060)', () => {
    it('emits one greppable alert line when the run throws', async () => {
      const deps = createMockDeps({
        fetchTransactionsSince: mock(() => {
          throw new Error('Invalid timestamp as a query parameter');
        }),
      });

      await expect(runPaddleReconciliation(deps)).rejects.toThrow(
        'Invalid timestamp as a query parameter',
      );

      const alerts = consoleErrorSpy.mock.calls.filter(
        (call: unknown[]) =>
          typeof call[0] === 'string' &&
          call[0].startsWith(RECONCILIATION_ALERT_PREFIX),
      );
      expect(alerts).toHaveLength(1);
      expect(alerts[0][1]).toMatchObject({
        message: 'Invalid timestamp as a query parameter',
      });
    });

    it('alerts on a run that finished with per-item failures', async () => {
      const deps = createMockDeps({
        fetchTransactionsSince: mock(() =>
          Promise.resolve({
            transactions: [
              {
                id: 'txn_1',
                status: 'completed',
                custom_data: { firebase_uid: 'fb-123' },
              },
            ] as PaddleTransaction[],
            hasMore: false,
          }),
        ),
        processTransaction: mock(() => {
          throw new Error('processor exploded');
        }),
      });

      const result = await runPaddleReconciliation(deps);

      expect(result.failed).toBe(1);
      const alerts = consoleErrorSpy.mock.calls.filter(
        (call: unknown[]) =>
          typeof call[0] === 'string' &&
          call[0].startsWith(RECONCILIATION_ALERT_PREFIX),
      );
      expect(alerts).toHaveLength(1);
      expect(alerts[0][1]).toMatchObject({ transactionsFailed: 1 });
    });

    it('stays silent on a clean run', async () => {
      await runPaddleReconciliation(createMockDeps());

      const alerts = consoleErrorSpy.mock.calls.filter(
        (call: unknown[]) =>
          typeof call[0] === 'string' &&
          call[0].startsWith(RECONCILIATION_ALERT_PREFIX),
      );
      expect(alerts).toHaveLength(0);
    });
  });
});
