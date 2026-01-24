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
    const fn = vi.fn().mockRejectedValue(new Error('fail'));
    const delays: number[] = [];

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((cb: () => void, delay?: number) => {
      delays.push(delay as number);
      cb();
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });

    try {
      await retryWithBackoff(fn, {
        maxRetries: 5,
        baseDelayMs: 1000,
        maxDelayMs: 3000,
      });
    } catch {
      // Expected to throw
    }

    // Delays should be: 1000, 2000, 3000, 3000, 3000 (capped)
    expect(delays).toEqual([1000, 2000, 3000, 3000, 3000]);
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
