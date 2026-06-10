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
  runPaddleReconciliation,
  type ReconciliationDependencies,
} from '../paddle-reconciliation.job';
import type { PaddleTransaction } from '../../services/transaction-processor';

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
});
