import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { pollUntilComplete, type PollCheckResult } from './pollUntilComplete';

// Test result type
interface TestResult {
  found: boolean;
  credits?: number;
  error?: string;
}

describe('pollUntilComplete', () => {
  let mockTime: number;

  beforeEach(() => {
    mockTime = 0;

    // Mock setTimeout to execute immediately (like retryWithBackoff.test.ts)
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb: () => void) => {
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    // Mock Date.now() - increment by 100ms each call to simulate time passing
    vi.spyOn(Date, 'now').mockImplementation(() => {
      const time = mockTime;
      mockTime += 100; // Auto-increment to prevent infinite loops
      return time;
    });

    // Suppress console output during tests
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Helper to make time jump past timeout
  const jumpPastTimeout = (afterCalls: number) => {
    let calls = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      calls++;
      if (calls > afterCalls) {
        return 100000; // Jump way past any timeout
      }
      return calls * 100;
    });
  };

  // ============================================================================
  // SUCCESS CASES
  // ============================================================================

  describe('successful polling', () => {
    it('should return success on first poll when check returns done', async () => {
      const checkFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true, credits: 100 },
      } as PollCheckResult<TestResult>);

      const reconcileFn = vi.fn().mockResolvedValue({
        done: false,
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 2000,
      });

      expect(result.success).toBe(true);
      expect(result.source).toBe('poll');
      expect(result.data).toEqual({ found: true, credits: 100 });
      expect(result.attempts).toBe(1);
      expect(checkFn).toHaveBeenCalledTimes(1);
      expect(reconcileFn).not.toHaveBeenCalled();
    });

    it('should return success after multiple poll attempts', async () => {
      let pollCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        pollCount++;
        if (pollCount < 3) {
          return { done: false };
        }
        return { done: true, result: { found: true, credits: 250 } };
      });

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(true);
      expect(result.source).toBe('poll');
      expect(result.data?.credits).toBe(250);
      expect(result.attempts).toBe(3);
      expect(reconcileFn).not.toHaveBeenCalled();
    });

    it('should return success from reconciliation when polling times out', async () => {
      // Force timeout after 3 calls
      jumpPastTimeout(3);

      const checkFn = vi.fn().mockResolvedValue({ done: false });

      const reconcileFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true, credits: 500 },
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 5000,
        pollIntervalMs: 2000,
      });

      expect(result.success).toBe(true);
      expect(result.source).toBe('reconcile');
      expect(result.data?.credits).toBe(500);
      expect(reconcileFn).toHaveBeenCalledTimes(1);
    });
  });

  // ============================================================================
  // FAILURE CASES
  // ============================================================================

  describe('failure handling', () => {
    it('should return failure when both polling and reconciliation fail', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockResolvedValue({
        done: false,
        error: 'Transaction not found',
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 3000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(false);
      expect(result.source).toBe('reconcile');
      expect(result.error).toBe('Transaction not found');
    });

    it('should return failure when reconciliation throws', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockRejectedValue(new Error('Network error'));

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 2000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(false);
      expect(result.source).toBe('error');
      expect(result.error).toBe('Network error');
    });

    it('should continue polling despite check function errors', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount < 3) {
          throw new Error('Temporary network error');
        }
        return { done: true, result: { found: true, credits: 100 } };
      });

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(true);
      expect(result.attempts).toBe(3);
      expect(reconcileFn).not.toHaveBeenCalled();
    });

    it('should return failure with default error message when reconciliation returns done: false without error', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockResolvedValue({ done: false });

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 1000,
        pollIntervalMs: 500,
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe('Not found after reconciliation');
    });
  });

  // ============================================================================
  // CALLBACKS
  // ============================================================================

  describe('callbacks', () => {
    it('should call onPollAttempt for each attempt', async () => {
      let pollCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        pollCount++;
        if (pollCount >= 3) {
          return { done: true, result: { found: true } };
        }
        return { done: false };
      });

      const reconcileFn = vi.fn();
      const onPollAttempt = vi.fn();

      await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
        onPollAttempt,
      });

      expect(onPollAttempt).toHaveBeenCalledTimes(3);
      expect(onPollAttempt).toHaveBeenNthCalledWith(1, 1, expect.any(Number));
      expect(onPollAttempt).toHaveBeenNthCalledWith(2, 2, expect.any(Number));
      expect(onPollAttempt).toHaveBeenNthCalledWith(3, 3, expect.any(Number));
    });

    it('should call onPollError when check throws', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount < 3) {
          throw new Error(`Error ${callCount}`);
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();
      const onPollError = vi.fn();

      await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
        onPollError,
      });

      expect(onPollError).toHaveBeenCalledTimes(2);
      expect(onPollError).toHaveBeenNthCalledWith(1, expect.any(Error), 1);
      expect(onPollError).toHaveBeenNthCalledWith(2, expect.any(Error), 2);
    });

    it('should not call onPollError when check returns error field without throwing', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount < 2) {
          return { done: false, error: 'Not ready' };
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();
      const onPollError = vi.fn();

      await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
        onPollError,
      });

      // Error field in result doesn't trigger onPollError - only thrown errors do
      expect(onPollError).not.toHaveBeenCalled();
    });
  });

  // ============================================================================
  // RESULT METADATA
  // ============================================================================

  describe('result metadata', () => {
    it('should include attempts count in result', async () => {
      let pollCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        pollCount++;
        if (pollCount >= 5) {
          return { done: true, result: { found: true } };
        }
        return { done: false };
      });

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 500,
      });

      expect(result.attempts).toBe(5);
    });

    it('should include elapsedMs in result', async () => {
      const checkFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true },
      } as PollCheckResult<TestResult>);

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
      });

      expect(result.elapsedMs).toBeDefined();
      expect(typeof result.elapsedMs).toBe('number');
    });

    it('should set source to "poll" when found via polling', async () => {
      const checkFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true },
      } as PollCheckResult<TestResult>);

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
      });

      expect(result.source).toBe('poll');
    });

    it('should set source to "reconcile" when found via reconciliation', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true },
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 1000,
        pollIntervalMs: 500,
      });

      expect(result.source).toBe('reconcile');
    });

    it('should set source to "error" when reconciliation throws', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockRejectedValue(new Error('API error'));

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 1000,
        pollIntervalMs: 500,
      });

      expect(result.source).toBe('error');
    });
  });

  // ============================================================================
  // EDGE CASES
  // ============================================================================

  describe('edge cases', () => {
    it('should handle check returning error without throwing', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount < 3) {
          return { done: false, error: 'Not ready yet' };
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 30000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(true);
      expect(result.data?.found).toBe(true);
    });

    it('should handle done: true but undefined result by continuing to poll', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return { done: true, result: undefined }; // Unexpected
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 5000,
        pollIntervalMs: 1000,
      });

      // Should continue polling since result is undefined
      expect(callCount).toBe(2);
      expect(result.success).toBe(true);
    });

    it('should use default values when options not provided', async () => {
      const checkFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true },
      } as PollCheckResult<TestResult>);

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        // No maxWaitMs, pollIntervalMs, etc.
      });

      expect(result.success).toBe(true);
      // Defaults should be: maxWaitMs=30000, pollIntervalMs=2000, maxPollIntervalMs=5000
    });

    it('should preserve data from checkFn result', async () => {
      const complexResult: TestResult = {
        found: true,
        credits: 999,
      };

      const checkFn = vi.fn().mockResolvedValue({
        done: true,
        result: complexResult,
      } as PollCheckResult<TestResult>);

      const reconcileFn = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
      });

      expect(result.data).toEqual(complexResult);
    });

    it('should handle non-Error thrown objects in reconciliation', async () => {
      jumpPastTimeout(2);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockRejectedValue('String error');

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 1000,
        pollIntervalMs: 500,
      });

      expect(result.success).toBe(false);
      expect(result.source).toBe('error');
      expect(result.error).toBe('Reconciliation failed');
    });
  });

  // ============================================================================
  // BACKOFF BEHAVIOR
  // ============================================================================

  describe('exponential backoff', () => {
    it('should track consecutive errors for backoff calculation', async () => {
      let errorCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        errorCount++;
        if (errorCount < 4) {
          throw new Error('Network error');
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();
      const onPollError = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 60000,
        pollIntervalMs: 1000,
        maxPollIntervalMs: 5000,
        onPollError,
      });

      expect(result.success).toBe(true);
      expect(onPollError).toHaveBeenCalledTimes(3);
    });

    it('should reset consecutive errors on successful check', async () => {
      let callCount = 0;
      const checkFn = vi.fn().mockImplementation(async () => {
        callCount++;
        // Fail on 1-2, succeed (not done) on 3, fail on 4, succeed (done) on 5
        if (callCount === 1 || callCount === 2) {
          throw new Error('Error');
        }
        if (callCount === 3) {
          return { done: false }; // Success but not done
        }
        if (callCount === 4) {
          throw new Error('Error');
        }
        return { done: true, result: { found: true } };
      });

      const reconcileFn = vi.fn();
      const onPollError = vi.fn();

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 60000,
        pollIntervalMs: 1000,
        onPollError,
      });

      expect(result.success).toBe(true);
      // Errors on calls 1, 2, and 4
      expect(onPollError).toHaveBeenCalledTimes(3);
    });
  });

  // ============================================================================
  // TIMEOUT BEHAVIOR
  // ============================================================================

  describe('timeout behavior', () => {
    it('should timeout and call reconcile when maxWaitMs is exceeded', async () => {
      // Simulate time passing to exceed maxWaitMs after a few polls
      jumpPastTimeout(3);

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true, credits: 100 },
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 5000,
        pollIntervalMs: 1000,
      });

      expect(result.success).toBe(true);
      expect(result.source).toBe('reconcile');
      expect(reconcileFn).toHaveBeenCalledTimes(1);
    });

    it('should poll multiple times before timeout when check keeps returning not done', async () => {
      let pollCount = 0;

      // Time increases slowly, then jumps past timeout
      vi.spyOn(Date, 'now').mockImplementation(() => {
        pollCount++;
        // Return time that slowly increases then jumps past timeout
        if (pollCount > 5) {
          return 50000; // Jump way past timeout
        }
        return pollCount * 500; // 500ms increments
      });

      const checkFn = vi.fn().mockResolvedValue({ done: false });
      const reconcileFn = vi.fn().mockResolvedValue({
        done: true,
        result: { found: true },
      } as PollCheckResult<TestResult>);

      const result = await pollUntilComplete<TestResult>({
        label: 'test',
        checkFn,
        reconcileFn,
        maxWaitMs: 5000,
        pollIntervalMs: 1000,
      });

      // Should have polled several times before timeout
      expect(checkFn.mock.calls.length).toBeGreaterThan(1);
      expect(result.source).toBe('reconcile');
    });
  });
});
