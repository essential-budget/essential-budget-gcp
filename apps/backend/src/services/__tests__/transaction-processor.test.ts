/**
 * Unit Tests: Transaction Processor Service
 *
 * Tests the shared transaction processing logic used by webhooks,
 * client reconciliation, and background jobs.
 *
 * Note: Test environment is set up by test-preload.ts (DATABASE_URL, PADDLE_* env vars)
 */

import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';
// Type-only: erased at runtime, so it does not disturb the mock ordering below.
import type { SubscriptionWriteGuard } from '../../repositories/subscription.repository';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.PADDLE_CREDITS_100_PRICE_ID ||= 'pri_100';
process.env.PADDLE_CREDITS_250_PRICE_ID ||= 'pri_250';
process.env.PADDLE_CREDITS_500_PRICE_ID ||= 'pri_500';
process.env.PADDLE_CREDITS_1000_PRICE_ID ||= 'pri_1000';
process.env.PADDLE_AI_CREDITS_PRICE_ID ||= 'pri_ai_500';

// Mock the dependencies
const mockCreditsService = {
  processPurchase: mock(() => Promise.resolve()),
};

const mockAiCreditsService = {
  processPurchase: mock(() => Promise.resolve()),
  processRefund: mock(() => Promise.resolve()),
};

// The real repository returns the written row, and null ONLY when a guarded
// write applied to no row. The default here must therefore be a row: a mock
// that resolves undefined would make every subscription payment look refused.
const mockSubscriptionRepo = {
  upsert: mock(
    (
      _data: Record<string, unknown>,
      _guard?: SubscriptionWriteGuard,
    ): Promise<unknown> =>
      Promise.resolve({ id: 'sub-row-1', status: 'active', tier: 'premium' }),
  ),
};

const mockRecordCompletedSubscriptionPayment = mock(() => Promise.resolve());

// bun's mock.module is process-global with no unmock, and file PRELOADING can
// race test execution (D-034/D-035): a naked replacement here rewires the
// live bindings of every suite in the run - it silently swallowed the REAL
// ai-credits.service in its own unit suite. So each mock SPREADS the real
// module and delegates back to it except while THIS file's tests are running
// (the recipes-route pattern, toggled per-test below).
const realCreditsModule = { ...(await import('../credits.service')) };
const realAiCreditsModule = { ...(await import('../ai-credits.service')) };
const realSubscriptionRepoModule = {
  ...(await import('../../repositories/subscription.repository')),
};

let processorMocksActive = false;

mock.module('../credits.service', () => ({
  ...realCreditsModule,
  createCreditsService: (
    ...args: Parameters<typeof realCreditsModule.createCreditsService>
  ) =>
    processorMocksActive
      ? (mockCreditsService as unknown as ReturnType<
          typeof realCreditsModule.createCreditsService
        >)
      : realCreditsModule.createCreditsService(...args),
}));

mock.module('../ai-credits.service', () => ({
  ...realAiCreditsModule,
  createAiCreditsService: (
    ...args: Parameters<typeof realAiCreditsModule.createAiCreditsService>
  ) =>
    processorMocksActive
      ? (mockAiCreditsService as unknown as ReturnType<
          typeof realAiCreditsModule.createAiCreditsService
        >)
      : realAiCreditsModule.createAiCreditsService(...args),
}));

mock.module('../../repositories/subscription.repository', () => ({
  ...realSubscriptionRepoModule,
  createSubscriptionRepository: (
    ...args: Parameters<
      typeof realSubscriptionRepoModule.createSubscriptionRepository
    >
  ) =>
    processorMocksActive
      ? (mockSubscriptionRepo as unknown as ReturnType<
          typeof realSubscriptionRepoModule.createSubscriptionRepository
        >)
      : realSubscriptionRepoModule.createSubscriptionRepository(...args),
}));

const realLedgerModule = {
  ...(await import('../subscription-payment-ledger')),
};

mock.module('../subscription-payment-ledger', () => ({
  ...realLedgerModule,
  recordCompletedSubscriptionPayment: (
    ...args: Parameters<
      typeof realLedgerModule.recordCompletedSubscriptionPayment
    >
  ) =>
    processorMocksActive
      ? mockRecordCompletedSubscriptionPayment()
      : realLedgerModule.recordCompletedSubscriptionPayment(...args),
}));

// Import after mocks are set up
import {
  processTransactionCompleted,
  type PaddleTransaction,
} from '../transaction-processor';

describe('Transaction Processor Service', () => {
  beforeEach(() => {
    processorMocksActive = true;
    mockCreditsService.processPurchase.mockClear();
    mockAiCreditsService.processPurchase.mockClear();
    mockAiCreditsService.processRefund.mockClear();
    mockSubscriptionRepo.upsert.mockReset();
    mockSubscriptionRepo.upsert.mockImplementation(() =>
      Promise.resolve({ id: 'sub-row-1', status: 'active', tier: 'premium' }),
    );
    mockRecordCompletedSubscriptionPayment.mockClear();
  });

  afterEach(() => {
    processorMocksActive = false;
  });

  describe('processTransactionCompleted', () => {
    const baseParams = {
      pgUserId: 'user-123',
      firebaseUid: 'firebase-uid-123',
      userEmail: 'test@example.com',
      requestId: 'req-123',
    };

    describe('Credit Pack Purchases', () => {
      it('should process 100 credit pack purchase', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_abc123',
          status: 'completed',
          currency_code: 'USD',
          items: [{ price: { id: 'pri_100' } }],
          details: { totals: { total: '999' } }, // $9.99 in cents
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('credits');
        expect(result.credits).toBe(100);
        expect(mockCreditsService.processPurchase).toHaveBeenCalledTimes(1);
        expect(mockCreditsService.processPurchase).toHaveBeenCalledWith(
          expect.objectContaining({
            pgUserId: 'user-123',
            transactionId: 'txn_abc123',
            credits: 100,
            amount: 9.99,
            currency: 'USD',
          }),
        );
      });

      it('should process 500 credit pack purchase', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_def456',
          status: 'completed',
          currency_code: 'USD',
          items: [{ price: { id: 'pri_500' } }],
          details: { totals: { total: '3999' } },
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('credits');
        expect(result.credits).toBe(500);
      });

      it('should skip transaction with no price ID', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_no_price',
          status: 'completed',
          items: [],
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('skipped');
        expect(result.reason).toBe('no_price_id');
        expect(mockCreditsService.processPurchase).not.toHaveBeenCalled();
      });

      it('should skip transaction with unknown price ID', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_unknown',
          status: 'completed',
          items: [{ price: { id: 'pri_unknown' } }],
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('skipped');
        expect(result.reason).toBe('unknown_price_id');
        expect(mockCreditsService.processPurchase).not.toHaveBeenCalled();
      });
    });

    describe('AI Credit Pack Purchases (v2 pricing D8)', () => {
      // test-preload.ts sets PADDLE_AI_CREDITS_PRICE_ID=pri_ai_500
      it('routes the "500 AI Credits" price to the AI credits service, not icon credits', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_ai500',
          status: 'completed',
          currency_code: 'USD',
          items: [{ price: { id: 'pri_ai_500' } }],
          details: { totals: { total: '699' } }, // $6.99 in cents
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('ai_credits');
        expect(result.credits).toBe(500);
        expect(mockAiCreditsService.processPurchase).toHaveBeenCalledTimes(1);
        expect(mockAiCreditsService.processPurchase).toHaveBeenCalledWith(
          expect.objectContaining({
            pgUserId: 'user-123',
            firebaseUid: 'firebase-uid-123',
            transactionId: 'txn_ai500',
            priceId: 'pri_ai_500',
            credits: 500,
            amount: 6.99,
            currency: 'USD',
          }),
        );
        // The icon-credit path must NOT also fire for the same transaction.
        expect(mockCreditsService.processPurchase).not.toHaveBeenCalled();
      });

      it('icon-credit prices never reach the AI credits service', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_icon100',
          status: 'completed',
          currency_code: 'USD',
          items: [{ price: { id: 'pri_100' } }],
          details: { totals: { total: '999' } },
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('credits');
        expect(mockAiCreditsService.processPurchase).not.toHaveBeenCalled();
      });

      it('a subscription payment takes priority even when the AI price rides along', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_sub_ai',
          status: 'completed',
          subscription_id: 'sub_999',
          customer_id: 'cust_999',
          items: [{ price: { id: 'pri_ai_500' } }],
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('subscription');
        expect(mockAiCreditsService.processPurchase).not.toHaveBeenCalled();
      });
    });

    describe('Subscription Payments', () => {
      it('should process subscription payment', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_sub123',
          status: 'completed',
          subscription_id: 'sub_123',
          customer_id: 'cust_123',
          billed_at: '2026-08-09T12:00:00.000Z',
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('subscription');
        expect(mockRecordCompletedSubscriptionPayment).toHaveBeenCalledTimes(1);
        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledTimes(1);
        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            user_id: 'user-123',
            customerId: 'cust_123',
            subscriptionId: 'sub_123',
            transactionId: 'txn_sub123',
            status: 'active',
            tier: 'premium',
            source: 'paddle',
          }),
          // The write carries the age of the money, so the repository can
          // refuse a replay that would un-cancel a written-off subscription.
          {
            payment: {
              subscriptionId: 'sub_123',
              paidAt: new Date('2026-08-09T12:00:00.000Z'),
            },
          },
        );
      });

      it('falls back to created_at, and reports no timestamp at all rather than an invalid date', async () => {
        await processTransactionCompleted({
          ...baseParams,
          transaction: {
            id: 'txn_created_only',
            status: 'completed',
            subscription_id: 'sub_123',
            created_at: '2026-08-09T11:00:00.000Z',
          },
        });

        expect(mockSubscriptionRepo.upsert.mock.calls[0][1]).toEqual({
          payment: {
            subscriptionId: 'sub_123',
            paidAt: new Date('2026-08-09T11:00:00.000Z'),
          },
        });

        mockSubscriptionRepo.upsert.mockClear();
        await processTransactionCompleted({
          ...baseParams,
          transaction: {
            id: 'txn_bad_date',
            status: 'completed',
            subscription_id: 'sub_123',
            billed_at: 'not-a-date',
          },
        });

        // An Invalid Date would bind as a value no comparison is ever true
        // for; null says "unknown", which the statement treats as the
        // conservative case rather than as a passing comparison.
        expect(mockSubscriptionRepo.upsert.mock.calls[0][1]).toEqual({
          payment: { subscriptionId: 'sub_123', paidAt: null },
        });
      });

      it('reports a refused replay as skipped instead of as a granted subscription', async () => {
        // The repository refuses the write when this money is older than the
        // state it would overwrite: the row already wrote this subscription
        // off (an approved chargeback, D-068, replayed by the hourly job an
        // hour later), or the row has since moved to a subscription this
        // payment never bought. The processor must not then tell its caller a
        // subscription payment was processed.
        mockSubscriptionRepo.upsert.mockImplementation(() =>
          Promise.resolve(null),
        );

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction: {
            id: 'txn_charged_back',
            status: 'completed',
            subscription_id: 'sub_123',
            billed_at: '2026-07-09T12:00:00.000Z',
          },
        });

        expect(result).toEqual({
          type: 'skipped',
          reason: 'stale_subscription_payment',
        });
      });

      it('stores the paid-for subscription id, so the sweep never re-reads a dead one', async () => {
        // The money path has to keep `subscriptions.subscription_id` current.
        // Only `subscription.created`/`updated` used to write it, and those
        // are exactly the webhooks the recovery job exists because they get
        // lost: a resubscriber (Paddle Billing mints a NEW id, a canceled
        // subscription cannot be reactivated) would otherwise be left with
        // the dead id on an active, paid row, and the hourly sweep would ask
        // Paddle about the dead one and cancel a paying customer.
        await processTransactionCompleted({
          ...baseParams,
          transaction: {
            id: 'txn_resub',
            status: 'completed',
            subscription_id: 'sub_new_after_resubscribe',
            customer_id: 'cust_123',
          },
        });

        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            subscriptionId: 'sub_new_after_resubscribe',
            status: 'active',
            tier: 'premium',
          }),
          expect.anything(),
        );
      });

      it('should prioritize subscription over credit purchase when subscription_id present', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_mixed',
          status: 'completed',
          subscription_id: 'sub_123',
          customer_id: 'cust_123',
          items: [{ price: { id: 'pri_100' } }], // Has credit price too
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('subscription');
        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledTimes(1);
        expect(mockCreditsService.processPurchase).not.toHaveBeenCalled();
      });
    });

    describe('Edge Cases', () => {
      it('should handle missing totals gracefully', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_no_totals',
          status: 'completed',
          items: [{ price: { id: 'pri_100' } }],
          // No details.totals
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('credits');
        expect(mockCreditsService.processPurchase).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: 0, // Falls back to 0
          }),
        );
      });

      it('should handle missing currency gracefully', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_no_currency',
          status: 'completed',
          items: [{ price: { id: 'pri_100' } }],
          details: { totals: { total: '999' } },
          // No currency_code
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('credits');
        expect(mockCreditsService.processPurchase).toHaveBeenCalledWith(
          expect.objectContaining({
            currency: 'USD', // Falls back to USD
          }),
        );
      });

      it('should pass IP and user agent when provided', async () => {
        const transaction: PaddleTransaction = {
          id: 'txn_with_metadata',
          status: 'completed',
          items: [{ price: { id: 'pri_100' } }],
          details: { totals: { total: '999' } },
          currency_code: 'USD',
        };

        await processTransactionCompleted({
          ...baseParams,
          transaction,
          ipAddress: '192.168.1.1',
          userAgent: 'Test Agent',
        });

        expect(mockCreditsService.processPurchase).toHaveBeenCalledWith(
          expect.objectContaining({
            ipAddress: '192.168.1.1',
            userAgent: 'Test Agent',
          }),
        );
      });
    });
  });
});
