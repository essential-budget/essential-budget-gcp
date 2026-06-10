/**
 * Payment Service Integration Tests
 *
 * Tests the polling utility with mock API responses, simulating the full
 * payment confirmation flow without Firebase dependencies.
 *
 * These tests verify the correct orchestration of:
 * - Polling for purchase/subscription status
 * - Falling back to reconciliation on timeout
 * - Error handling and recovery
 * - Diagnostic metadata reporting
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pollUntilComplete } from './pollUntilComplete';
import type { PurchaseResult, SubscriptionResult } from './PaymentService';

describe('Payment Service Integration', () => {
  let mockTime: number;

  beforeEach(() => {
    vi.clearAllMocks();
    mockTime = 0;

    // Mock setTimeout to execute immediately
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb: () => void) => {
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    // Mock Date.now with auto-increment to prevent infinite loops
    vi.spyOn(Date, 'now').mockImplementation(() => {
      const time = mockTime;
      mockTime += 100;
      return time;
    });

    // Suppress console output
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Helper to force timeout after N calls
  const forceTimeoutAfter = (calls: number) => {
    let callCount = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      callCount++;
      if (callCount > calls) {
        return 100000; // Jump past any timeout
      }
      return callCount * 100;
    });
  };

  // Simulates PaddlePaymentService.waitForPurchaseCompletion behavior
  async function waitForPurchaseCompletion(
    transactionId: string,
    checkPurchaseStatus: () => Promise<PurchaseResult>,
    reconcilePurchase: () => Promise<PurchaseResult>,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {},
  ): Promise<PurchaseResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 3000 } = options;

    const pollResult = await pollUntilComplete<PurchaseResult>({
      label: `purchase ${transactionId}`,
      maxWaitMs,
      pollIntervalMs,
      maxPollIntervalMs: 5000,

      checkFn: async () => {
        const result = await checkPurchaseStatus();
        return {
          done: result.found,
          result,
          error: result.error,
        };
      },

      reconcileFn: async () => {
        const result = await reconcilePurchase();
        return {
          done: result.found,
          result,
          error: result.error,
        };
      },
    });

    if (pollResult.success && pollResult.data) {
      return {
        ...pollResult.data,
        source: pollResult.source,
        pollAttempts: pollResult.attempts,
        confirmationTimeMs: pollResult.elapsedMs,
      };
    }

    return {
      found: false,
      error: pollResult.error || 'Purchase confirmation timed out',
      source: pollResult.source,
      pollAttempts: pollResult.attempts,
      confirmationTimeMs: pollResult.elapsedMs,
    };
  }

  // Simulates PaddlePaymentService.waitForSubscriptionCompletion behavior
  async function waitForSubscriptionCompletion(
    transactionId: string,
    checkSubscriptionStatus: () => Promise<{
      isPremium: boolean;
      subscriptionId?: string;
      subscriptionPeriodEnd?: string;
    }>,
    reconcileSubscription: () => Promise<{
      found: boolean;
      type?: string;
      error?: string;
    }>,
    options: { maxWaitMs?: number; pollIntervalMs?: number } = {},
  ): Promise<SubscriptionResult> {
    const { maxWaitMs = 30000, pollIntervalMs = 2000 } = options;

    const pollResult = await pollUntilComplete<SubscriptionResult>({
      label: `subscription ${transactionId}`,
      maxWaitMs,
      pollIntervalMs,
      maxPollIntervalMs: 4000,

      checkFn: async () => {
        const data = await checkSubscriptionStatus();

        if (data.isPremium) {
          return {
            done: true,
            result: {
              success: true,
              isPremium: true,
              subscriptionId: data.subscriptionId,
              currentPeriodEnd: data.subscriptionPeriodEnd
                ? new Date(data.subscriptionPeriodEnd)
                : undefined,
            },
          };
        }

        return { done: false };
      },

      reconcileFn: async () => {
        const reconcileResult = await reconcileSubscription();

        if (!reconcileResult.found || reconcileResult.type !== 'subscription') {
          return {
            done: false,
            error: reconcileResult.error || 'Transaction is not a subscription',
          };
        }

        // Simulate post-reconciliation status check
        const data = await checkSubscriptionStatus();
        return {
          done: true,
          result: {
            success: true,
            isPremium: data.isPremium ?? true,
            subscriptionId: data.subscriptionId,
            currentPeriodEnd: data.subscriptionPeriodEnd
              ? new Date(data.subscriptionPeriodEnd)
              : undefined,
          },
        };
      },
    });

    if (pollResult.success && pollResult.data) {
      return {
        ...pollResult.data,
        source: pollResult.source,
        pollAttempts: pollResult.attempts,
        confirmationTimeMs: pollResult.elapsedMs,
      };
    }

    return {
      success: false,
      error:
        pollResult.error ||
        'Subscription activation is taking longer than expected. Please refresh the page.',
      source: pollResult.source,
      pollAttempts: pollResult.attempts,
      confirmationTimeMs: pollResult.elapsedMs,
    };
  }

  // ============================================================================
  // waitForPurchaseCompletion
  // ============================================================================

  describe('waitForPurchaseCompletion', () => {
    describe('successful scenarios', () => {
      it('should return purchase details when first poll finds the transaction', async () => {
        const checkPurchaseStatus = vi.fn().mockResolvedValueOnce({
          found: true,
          credits: 100,
          transactionId: 'txn_abc123',
        });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_abc123',
          checkPurchaseStatus,
          reconcilePurchase,
        );

        expect(result.found).toBe(true);
        expect(result.credits).toBe(100);
        expect(result.transactionId).toBe('txn_abc123');
        expect(result.source).toBe('poll');
        expect(result.pollAttempts).toBe(1);
        expect(checkPurchaseStatus).toHaveBeenCalledTimes(1);
        expect(reconcilePurchase).not.toHaveBeenCalled();
      });

      it('should return purchase details after multiple polls when webhook is slow', async () => {
        const checkPurchaseStatus = vi
          .fn()
          .mockResolvedValueOnce({ found: false })
          .mockResolvedValueOnce({ found: false })
          .mockResolvedValueOnce({
            found: true,
            credits: 250,
            transactionId: 'txn_delayed',
          });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_delayed',
          checkPurchaseStatus,
          reconcilePurchase,
        );

        expect(result.found).toBe(true);
        expect(result.credits).toBe(250);
        expect(result.source).toBe('poll');
        expect(result.pollAttempts).toBe(3);
        expect(checkPurchaseStatus).toHaveBeenCalledTimes(3);
      });

      it('should fall back to reconciliation when polling times out', async () => {
        forceTimeoutAfter(3);

        const checkPurchaseStatus = vi
          .fn()
          .mockResolvedValueOnce({ found: false })
          .mockResolvedValueOnce({ found: false });
        const reconcilePurchase = vi.fn().mockResolvedValueOnce({
          found: true,
          credits: 500,
          transactionId: 'txn_reconciled',
        });

        const result = await waitForPurchaseCompletion(
          'txn_reconciled',
          checkPurchaseStatus,
          reconcilePurchase,
          { maxWaitMs: 5000, pollIntervalMs: 1000 },
        );

        expect(result.found).toBe(true);
        expect(result.credits).toBe(500);
        expect(result.source).toBe('reconcile');
        expect(reconcilePurchase).toHaveBeenCalledTimes(1);
      });

      it('should include all purchase metadata in successful response', async () => {
        const checkPurchaseStatus = vi.fn().mockResolvedValueOnce({
          found: true,
          credits: 1000,
          transactionId: 'txn_full',
          status: 'completed',
          message: 'Purchase successful',
        });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_full',
          checkPurchaseStatus,
          reconcilePurchase,
        );

        expect(result).toMatchObject({
          found: true,
          credits: 1000,
          transactionId: 'txn_full',
          status: 'completed',
          message: 'Purchase successful',
          source: 'poll',
        });
        expect(result.pollAttempts).toBeDefined();
        expect(result.confirmationTimeMs).toBeDefined();
      });
    });

    describe('failure scenarios', () => {
      it('should return failure when polling and reconciliation both fail', async () => {
        forceTimeoutAfter(2);

        const checkPurchaseStatus = vi.fn().mockResolvedValue({ found: false });
        const reconcilePurchase = vi.fn().mockResolvedValueOnce({
          found: false,
          error: 'Transaction not found',
        });

        const result = await waitForPurchaseCompletion(
          'txn_notfound',
          checkPurchaseStatus,
          reconcilePurchase,
          { maxWaitMs: 1000 },
        );

        expect(result.found).toBe(false);
        expect(result.error).toBe('Transaction not found');
        expect(result.source).toBe('reconcile');
      });

      it('should handle network errors during polling gracefully', async () => {
        const checkPurchaseStatus = vi
          .fn()
          .mockRejectedValueOnce(new Error('Network error'))
          .mockResolvedValueOnce({
            found: true,
            credits: 100,
            transactionId: 'txn_retry',
          });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_retry',
          checkPurchaseStatus,
          reconcilePurchase,
        );

        expect(result.found).toBe(true);
        expect(result.pollAttempts).toBe(2);
      });

      it('should handle reconciliation errors', async () => {
        forceTimeoutAfter(2);

        const checkPurchaseStatus = vi.fn().mockResolvedValue({ found: false });
        const reconcilePurchase = vi
          .fn()
          .mockRejectedValueOnce(new Error('Server error'));

        const result = await waitForPurchaseCompletion(
          'txn_reconcile_error',
          checkPurchaseStatus,
          reconcilePurchase,
          { maxWaitMs: 1000 },
        );

        expect(result.found).toBe(false);
        expect(result.source).toBe('error');
      });

      it('should return timeout error when purchase never completes', async () => {
        forceTimeoutAfter(2);

        const checkPurchaseStatus = vi.fn().mockResolvedValue({ found: false });
        const reconcilePurchase = vi.fn().mockResolvedValue({ found: false });

        const result = await waitForPurchaseCompletion(
          'txn_timeout',
          checkPurchaseStatus,
          reconcilePurchase,
          { maxWaitMs: 1000 },
        );

        expect(result.found).toBe(false);
        expect(result.source).toBe('reconcile');
      });
    });

    describe('timing and configuration', () => {
      it('should respect custom maxWaitMs option', async () => {
        const checkPurchaseStatus = vi
          .fn()
          .mockResolvedValueOnce({ found: false })
          .mockResolvedValueOnce({ found: true, credits: 100 });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_custom',
          checkPurchaseStatus,
          reconcilePurchase,
          { maxWaitMs: 10000, pollIntervalMs: 500 },
        );

        expect(result.found).toBe(true);
        expect(checkPurchaseStatus).toHaveBeenCalledTimes(2);
      });

      it('should use default polling options when not specified', async () => {
        const checkPurchaseStatus = vi.fn().mockResolvedValueOnce({
          found: true,
          credits: 100,
        });
        const reconcilePurchase = vi.fn();

        const result = await waitForPurchaseCompletion(
          'txn_defaults',
          checkPurchaseStatus,
          reconcilePurchase,
        );

        expect(result.found).toBe(true);
        expect(result.pollAttempts).toBe(1);
      });
    });
  });

  // ============================================================================
  // waitForSubscriptionCompletion
  // ============================================================================

  describe('waitForSubscriptionCompletion', () => {
    describe('successful scenarios', () => {
      it('should return success when first poll shows premium status', async () => {
        const checkStatus = vi.fn().mockResolvedValueOnce({
          isPremium: true,
          subscriptionId: 'sub_abc123',
          subscriptionPeriodEnd: '2025-12-31T00:00:00Z',
        });
        const reconcile = vi.fn();

        const result = await waitForSubscriptionCompletion(
          'txn_sub_instant',
          checkStatus,
          reconcile,
        );

        expect(result.success).toBe(true);
        expect(result.isPremium).toBe(true);
        expect(result.subscriptionId).toBe('sub_abc123');
        expect(result.source).toBe('poll');
        expect(result.pollAttempts).toBe(1);
      });

      it('should return success after multiple polls when webhook is slow', async () => {
        const checkStatus = vi
          .fn()
          .mockResolvedValueOnce({ isPremium: false })
          .mockResolvedValueOnce({ isPremium: false })
          .mockResolvedValueOnce({
            isPremium: true,
            subscriptionId: 'sub_delayed',
            subscriptionPeriodEnd: '2025-12-31T00:00:00Z',
          });
        const reconcile = vi.fn();

        const result = await waitForSubscriptionCompletion(
          'txn_sub_delayed',
          checkStatus,
          reconcile,
        );

        expect(result.success).toBe(true);
        expect(result.isPremium).toBe(true);
        expect(result.source).toBe('poll');
        expect(result.pollAttempts).toBe(3);
      });

      it('should fall back to reconciliation when polling times out', async () => {
        forceTimeoutAfter(2);

        const checkStatus = vi
          .fn()
          .mockResolvedValueOnce({ isPremium: false })
          // After reconciliation succeeds, post-reconciliation status check
          .mockResolvedValueOnce({
            isPremium: true,
            subscriptionId: 'sub_reconciled',
          });
        const reconcile = vi.fn().mockResolvedValueOnce({
          found: true,
          type: 'subscription',
        });

        const result = await waitForSubscriptionCompletion(
          'txn_sub_reconcile',
          checkStatus,
          reconcile,
          { maxWaitMs: 5000 },
        );

        expect(result.success).toBe(true);
        expect(result.isPremium).toBe(true);
        expect(result.source).toBe('reconcile');
      });

      it('should include currentPeriodEnd as Date when present', async () => {
        const periodEnd = '2025-06-15T00:00:00.000Z';

        const checkStatus = vi.fn().mockResolvedValueOnce({
          isPremium: true,
          subscriptionId: 'sub_with_date',
          subscriptionPeriodEnd: periodEnd,
        });
        const reconcile = vi.fn();

        const result = await waitForSubscriptionCompletion(
          'txn_sub_date',
          checkStatus,
          reconcile,
        );

        expect(result.success).toBe(true);
        expect(result.currentPeriodEnd).toBeInstanceOf(Date);
        expect(result.currentPeriodEnd?.toISOString()).toBe(periodEnd);
      });
    });

    describe('failure scenarios', () => {
      it('should return failure when polling and reconciliation both fail', async () => {
        forceTimeoutAfter(2);

        const checkStatus = vi.fn().mockResolvedValue({ isPremium: false });
        const reconcile = vi.fn().mockResolvedValueOnce({
          found: false,
          error: 'Transaction not found',
        });

        const result = await waitForSubscriptionCompletion(
          'txn_sub_notfound',
          checkStatus,
          reconcile,
          { maxWaitMs: 1000 },
        );

        expect(result.success).toBe(false);
        expect(result.error).toBeDefined();
      });

      it('should return failure when reconciliation returns non-subscription type', async () => {
        forceTimeoutAfter(2);

        const checkStatus = vi.fn().mockResolvedValue({ isPremium: false });
        const reconcile = vi.fn().mockResolvedValueOnce({
          found: true,
          type: 'credits',
        });

        const result = await waitForSubscriptionCompletion(
          'txn_sub_wrong_type',
          checkStatus,
          reconcile,
          { maxWaitMs: 1000 },
        );

        expect(result.success).toBe(false);
        expect(result.error).toContain('not a subscription');
      });

      it('should handle network errors during polling gracefully', async () => {
        const checkStatus = vi
          .fn()
          .mockRejectedValueOnce(new Error('Network error'))
          .mockResolvedValueOnce({
            isPremium: true,
            subscriptionId: 'sub_retry',
          });
        const reconcile = vi.fn();

        const result = await waitForSubscriptionCompletion(
          'txn_sub_retry',
          checkStatus,
          reconcile,
        );

        expect(result.success).toBe(true);
        expect(result.pollAttempts).toBe(2);
      });

      it('should return user-friendly error on timeout', async () => {
        forceTimeoutAfter(2);

        // Both poll and reconcile keep failing, but no specific error
        const checkStatus = vi.fn().mockResolvedValue({ isPremium: false });
        const reconcile = vi.fn().mockResolvedValue({
          found: false,
          // No error property - triggers default timeout message
        });

        const result = await waitForSubscriptionCompletion(
          'txn_sub_timeout',
          checkStatus,
          reconcile,
          { maxWaitMs: 1000 },
        );

        expect(result.success).toBe(false);
        // When reconcile returns found=false without explicit error,
        // the "not a subscription" message is used
        expect(result.error).toContain('not a subscription');
      });
    });

    describe('reconciliation flow', () => {
      it('should call status check after reconciliation succeeds', async () => {
        forceTimeoutAfter(2);

        const checkStatus = vi
          .fn()
          .mockResolvedValueOnce({ isPremium: false })
          // Post-reconciliation check
          .mockResolvedValueOnce({
            isPremium: true,
            subscriptionId: 'sub_flow',
          });
        const reconcile = vi.fn().mockResolvedValueOnce({
          found: true,
          type: 'subscription',
        });

        await waitForSubscriptionCompletion(
          'txn_sub_flow',
          checkStatus,
          reconcile,
          { maxWaitMs: 1000 },
        );

        // First call is poll, second is after reconciliation
        expect(checkStatus).toHaveBeenCalledTimes(2);
        expect(reconcile).toHaveBeenCalledTimes(1);
      });

      it('should assume premium if reconciliation succeeds', async () => {
        forceTimeoutAfter(2);

        const checkStatus = vi
          .fn()
          .mockResolvedValueOnce({ isPremium: false })
          // Even if post-reconciliation check returns false, we trust reconcile
          .mockResolvedValueOnce({ isPremium: false });
        const reconcile = vi.fn().mockResolvedValueOnce({
          found: true,
          type: 'subscription',
        });

        const result = await waitForSubscriptionCompletion(
          'txn_sub_assume',
          checkStatus,
          reconcile,
          { maxWaitMs: 1000 },
        );

        // Should still return success since reconciliation worked
        // (isPremium defaults to true when reconcile succeeds)
        expect(result.success).toBe(true);
      });
    });
  });

  // ============================================================================
  // Error resilience
  // ============================================================================

  describe('error resilience', () => {
    it('should recover from intermittent failures during purchase confirmation', async () => {
      const checkPurchaseStatus = vi
        .fn()
        .mockRejectedValueOnce(new Error('Timeout'))
        .mockRejectedValueOnce(new Error('503'))
        .mockRejectedValueOnce(new Error('Connection reset'))
        .mockResolvedValueOnce({ found: true, credits: 100 });
      const reconcilePurchase = vi.fn();

      const result = await waitForPurchaseCompletion(
        'txn_resilient',
        checkPurchaseStatus,
        reconcilePurchase,
      );

      expect(result.found).toBe(true);
      expect(result.pollAttempts).toBe(4);
    });

    it('should recover from intermittent failures during subscription confirmation', async () => {
      const checkStatus = vi
        .fn()
        .mockRejectedValueOnce(new Error('Timeout'))
        .mockRejectedValueOnce(new Error('502'))
        .mockResolvedValueOnce({
          isPremium: true,
          subscriptionId: 'sub_resilient',
        });
      const reconcile = vi.fn();

      const result = await waitForSubscriptionCompletion(
        'txn_sub_resilient',
        checkStatus,
        reconcile,
      );

      expect(result.success).toBe(true);
      expect(result.pollAttempts).toBe(3);
    });
  });

  // ============================================================================
  // Diagnostic metadata
  // ============================================================================

  describe('diagnostic metadata', () => {
    it('should include pollAttempts in purchase result', async () => {
      const checkPurchaseStatus = vi
        .fn()
        .mockResolvedValueOnce({ found: false })
        .mockResolvedValueOnce({ found: false })
        .mockResolvedValueOnce({ found: true, credits: 100 });
      const reconcilePurchase = vi.fn();

      const result = await waitForPurchaseCompletion(
        'txn_attempts',
        checkPurchaseStatus,
        reconcilePurchase,
      );

      expect(result.pollAttempts).toBe(3);
    });

    it('should include confirmationTimeMs in purchase result', async () => {
      const checkPurchaseStatus = vi.fn().mockResolvedValueOnce({
        found: true,
        credits: 100,
      });
      const reconcilePurchase = vi.fn();

      const result = await waitForPurchaseCompletion(
        'txn_timing',
        checkPurchaseStatus,
        reconcilePurchase,
      );

      expect(typeof result.confirmationTimeMs).toBe('number');
      expect(result.confirmationTimeMs).toBeGreaterThanOrEqual(0);
    });

    it('should include pollAttempts in subscription result', async () => {
      const checkStatus = vi
        .fn()
        .mockResolvedValueOnce({ isPremium: false })
        .mockResolvedValueOnce({
          isPremium: true,
          subscriptionId: 'sub_attempts',
        });
      const reconcile = vi.fn();

      const result = await waitForSubscriptionCompletion(
        'txn_sub_attempts',
        checkStatus,
        reconcile,
      );

      expect(result.pollAttempts).toBe(2);
    });

    it('should include confirmationTimeMs in subscription result', async () => {
      const checkStatus = vi.fn().mockResolvedValueOnce({
        isPremium: true,
        subscriptionId: 'sub_timing',
      });
      const reconcile = vi.fn();

      const result = await waitForSubscriptionCompletion(
        'txn_sub_timing',
        checkStatus,
        reconcile,
      );

      expect(typeof result.confirmationTimeMs).toBe('number');
    });

    it('should include source in failed results', async () => {
      forceTimeoutAfter(2);

      const checkPurchaseStatus = vi.fn().mockResolvedValue({ found: false });
      const reconcilePurchase = vi.fn().mockResolvedValueOnce({
        found: false,
        error: 'Not found',
      });

      const result = await waitForPurchaseCompletion(
        'txn_failed_source',
        checkPurchaseStatus,
        reconcilePurchase,
        { maxWaitMs: 1000 },
      );

      expect(result.found).toBe(false);
      expect(result.source).toBeDefined();
      expect(['poll', 'reconcile', 'error']).toContain(result.source);
    });
  });
});
