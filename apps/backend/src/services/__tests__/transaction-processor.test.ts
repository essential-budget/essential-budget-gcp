/**
 * Unit Tests: Transaction Processor Service
 *
 * Tests the shared transaction processing logic used by webhooks,
 * client reconciliation, and background jobs.
 *
 * Note: Test environment is set up by test-preload.ts (DATABASE_URL, PADDLE_* env vars)
 */

import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test';

// Mock the dependencies
const mockCreditsService = {
  processPurchase: mock(() => Promise.resolve()),
};

const mockAiCreditsService = {
  processPurchase: mock(() => Promise.resolve()),
  processRefund: mock(() => Promise.resolve()),
};

const mockSubscriptionRepo = {
  upsert: mock(() => Promise.resolve()),
};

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
    mockSubscriptionRepo.upsert.mockClear();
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
        };

        const result = await processTransactionCompleted({
          ...baseParams,
          transaction,
        });

        expect(result.type).toBe('subscription');
        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledTimes(1);
        expect(mockSubscriptionRepo.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            user_id: 'user-123',
            customerId: 'cust_123',
            transactionId: 'txn_sub123',
            status: 'active',
            tier: 'premium',
            source: 'paddle',
          }),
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
