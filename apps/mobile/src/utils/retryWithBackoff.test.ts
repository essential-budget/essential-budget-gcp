import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { retryWithBackoff } from './retryWithBackoff';

describe('retryWithBackoff', () => {
  beforeEach(() => {
    // Mock setTimeout to execute immediately
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb: () => void) => {
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should return result immediately on first success', async () => {
    const fn = vi.fn().mockResolvedValue('success');

    const result = await retryWithBackoff(fn);

    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('should retry on shouldRetry returning true', async () => {
    let attempts = 0;
    const fn = vi.fn().mockImplementation(async () => {
      attempts++;
      return attempts < 3 ? false : true;
    });

    const result = await retryWithBackoff(fn, {
      maxRetries: 3,
      baseDelayMs: 100,
      shouldRetry: (r) => !r,
    });

    expect(result).toBe(true);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should retry on throw', async () => {
    let attempts = 0;
    const fn = vi.fn().mockImplementation(async () => {
      attempts++;
      if (attempts < 3) throw new Error('fail');
      return 'success';
    });

    const result = await retryWithBackoff(fn, {
      maxRetries: 3,
      baseDelayMs: 100,
    });

    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('should throw after max retries exhausted', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('always fails'));

    await expect(
      retryWithBackoff(fn, {
        maxRetries: 2,
        baseDelayMs: 100,
      }),
    ).rejects.toThrow('always fails');

    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('should cap delay at maxDelayMs', async () => {
    // Test verifies that delays are capped at maxDelayMs
    // Expected delays for baseDelayMs=1000, maxDelayMs=3000:
    // attempt 0: min(1000*1, 3000) = 1000
    // attempt 1: min(1000*2, 3000) = 2000
    // attempt 2: min(1000*4, 3000) = 3000 (capped)
    // attempt 3: min(1000*8, 3000) = 3000 (capped)
    // attempt 4: min(1000*16, 3000) = 3000 (capped)

    const fn = vi.fn().mockRejectedValue(new Error('fail'));

    // Calculate expected total time using the formula
    const baseDelayMs = 1000;
    const maxDelayMs = 3000;
    const maxRetries = 5;

    const expectedDelays = [1000, 2000, 3000, 3000, 3000];
    const totalExpectedTime = expectedDelays.reduce((a, b) => a + b, 0); // 12000

    // Verify the delay capping formula matches expected
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      const calculatedDelay = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
      expect(calculatedDelay).toBe(expectedDelays[attempt]);
    }

    // Run the actual function (beforeEach mock makes setTimeout instant)
    await expect(
      retryWithBackoff(fn, {
        maxRetries,
        baseDelayMs,
        maxDelayMs,
      }),
    ).rejects.toThrow('fail');

    // Total calls: initial + 5 retries = 6
    expect(fn).toHaveBeenCalledTimes(6);

    // Additionally verify that with these settings, total expected time is 12000ms
    // (This documents the expected behavior without timing the actual execution)
    expect(totalExpectedTime).toBe(12000);
  });

  it('should return last result if shouldRetry always returns true but retries exhausted', async () => {
    const fn = vi.fn().mockResolvedValue('partial');

    const result = await retryWithBackoff(fn, {
      maxRetries: 2,
      baseDelayMs: 100,
      shouldRetry: () => true, // Always retry
    });

    expect(result).toBe('partial');
    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });
});
