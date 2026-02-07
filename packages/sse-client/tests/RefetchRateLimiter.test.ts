import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RefetchRateLimiter } from '../src/sse/RefetchRateLimiter.js';

describe('RefetchRateLimiter', () => {
  let limiter: RefetchRateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    limiter = new RefetchRateLimiter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should allow the first refetch', () => {
    expect(limiter.canRefetch()).toBe(true);
  });

  it('should block an immediate second refetch after markRefetched', () => {
    limiter.markRefetched();
    expect(limiter.canRefetch()).toBe(false);
  });

  it('should allow refetch again after the interval has passed', () => {
    limiter.markRefetched();
    expect(limiter.canRefetch()).toBe(false);

    // Advance past the default 5-minute interval
    vi.advanceTimersByTime(300_000);
    expect(limiter.canRefetch()).toBe(true);
  });

  it('should fire onRefetchSkipped callback when refetch is blocked', () => {
    const skippedCallback = vi.fn();
    limiter.onRefetchSkipped(skippedCallback);

    limiter.markRefetched();
    limiter.canRefetch(); // Should be blocked, callback fires

    expect(skippedCallback).toHaveBeenCalledTimes(1);
  });

  it('should not fire onRefetchSkipped callback when refetch is allowed', () => {
    const skippedCallback = vi.fn();
    limiter.onRefetchSkipped(skippedCallback);

    // First call is allowed (no prior markRefetched)
    limiter.canRefetch();

    expect(skippedCallback).not.toHaveBeenCalled();
  });

  it('should clear timer on reset()', () => {
    limiter.markRefetched();
    expect(limiter.canRefetch()).toBe(false);

    limiter.reset();
    expect(limiter.canRefetch()).toBe(true);
  });

  it('should return correct getTimeUntilNextRefetch value', () => {
    // Before any refetch, time until next is 0
    expect(limiter.getTimeUntilNextRefetch()).toBe(0);

    limiter.markRefetched();
    expect(limiter.getTimeUntilNextRefetch()).toBe(300_000);

    vi.advanceTimersByTime(100_000);
    expect(limiter.getTimeUntilNextRefetch()).toBe(200_000);

    vi.advanceTimersByTime(200_000);
    expect(limiter.getTimeUntilNextRefetch()).toBe(0);
  });

  it('should support configurable minIntervalMs', () => {
    const customLimiter = new RefetchRateLimiter({ minIntervalMs: 10_000 });

    customLimiter.markRefetched();
    expect(customLimiter.canRefetch()).toBe(false);

    vi.advanceTimersByTime(9_999);
    expect(customLimiter.canRefetch()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(customLimiter.canRefetch()).toBe(true);
  });

  it('should update lastRefetchTime on each markRefetched call', () => {
    limiter.markRefetched();
    vi.advanceTimersByTime(100_000);

    // Mark again, resetting the interval
    limiter.markRefetched();
    expect(limiter.getTimeUntilNextRefetch()).toBe(300_000);

    // Verify refetch is still blocked
    expect(limiter.canRefetch()).toBe(false);
  });

  it('should return 0 for getTimeUntilNextRefetch after reset', () => {
    limiter.markRefetched();
    expect(limiter.getTimeUntilNextRefetch()).toBe(300_000);

    limiter.reset();
    expect(limiter.getTimeUntilNextRefetch()).toBe(0);
  });

  it('should fire skipped callback multiple times when refetch is repeatedly blocked', () => {
    const skippedCallback = vi.fn();
    limiter.onRefetchSkipped(skippedCallback);

    limiter.markRefetched();

    limiter.canRefetch();
    limiter.canRefetch();
    limiter.canRefetch();

    expect(skippedCallback).toHaveBeenCalledTimes(3);
  });

  it('should replace onRefetchSkipped callback when set again', () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    limiter.onRefetchSkipped(firstCallback);
    limiter.onRefetchSkipped(secondCallback);

    limiter.markRefetched();
    limiter.canRefetch();

    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });
});
