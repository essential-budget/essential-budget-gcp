/**
 * Unit Tests: Transaction Processor Service
 *
 * Tests the shared transaction processing logic used by webhooks,
 * client reconciliation, and background jobs.
 */

// Set up environment variables BEFORE any imports
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://localhost:5432/test';
process.env.PADDLE_CREDITS_100_PRICE_ID = 'pri_100';
process.env.PADDLE_CREDITS_250_PRICE_ID = 'pri_250';
process.env.PADDLE_CREDITS_500_PRICE_ID = 'pri_500';
process.env.PADDLE_CREDITS_1000_PRICE_ID = 'pri_1000';

import { describe, it, expect, beforeEach, mock } from 'bun:test';

// Mock the dependencies
const mockCreditsService = {
  processPurchase: mock(() => Promise.resolve()),
};

const mockSubscriptionRepo = {
  upsert: mock(() => Promise.resolve()),
};

// Mock the module imports - must be before importing transaction-processor
mock.module('../credits.service', () => ({
  createCreditsService: () => mockCreditsService,
}));

mock.module('../../repositories/subscription.repository', () => ({
  createSubscriptionRepository: () => mockSubscriptionRepo,
}));

// Import after mocks are set up
import { processTransactionCompleted, type PaddleTransaction } from '../transaction-processor';

describe('Transaction Processor Service', () => {
  beforeEach(() => {
    mockCreditsService.processPurchase.mockClear();
    mockSubscriptionRepo.upsert.mockClear();
  });

  describe('processTransactionCompleted', () => {
    const baseParams = {
      pgUserId: 'user-123',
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
          })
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
          })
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
          })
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
          })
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
          })
        );
      });
    });
  });
});
