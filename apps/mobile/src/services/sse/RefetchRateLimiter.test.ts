import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RefetchRateLimiter } from './RefetchRateLimiter';

describe('RefetchRateLimiter', () => {
  let limiter: RefetchRateLimiter;
  let mockNow: number;

  beforeEach(() => {
    mockNow = 1000000;
    vi.spyOn(Date, 'now').mockImplementation(() => mockNow);
    limiter = new RefetchRateLimiter();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should allow first refetch', () => {
    expect(limiter.canRefetch()).toBe(true);
  });

  it('should block refetch within interval', () => {
    expect(limiter.canRefetch()).toBe(true);
    limiter.markRefetched();

    expect(limiter.canRefetch()).toBe(false);

    // Advance 4 minutes (not enough - interval is 5 minutes)
    mockNow += 4 * 60 * 1000;
    expect(limiter.canRefetch()).toBe(false);
  });

  it('should allow refetch after interval', () => {
    limiter.markRefetched();

    // Advance 5 minutes
    mockNow += 5 * 60 * 1000;

    expect(limiter.canRefetch()).toBe(true);
  });

  it('should call onRefetchSkipped callback when blocked', () => {
    const callback = vi.fn();
    limiter.onRefetchSkipped(callback);

    limiter.markRefetched();
    limiter.canRefetch();

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('should reset correctly', () => {
    limiter.markRefetched();
    expect(limiter.canRefetch()).toBe(false);

    limiter.reset();
    expect(limiter.canRefetch()).toBe(true);
  });

  it('should report correct time until next refetch', () => {
    limiter.markRefetched();

    // Advance 2 minutes
    mockNow += 2 * 60 * 1000;

    const remaining = limiter.getTimeUntilNextRefetch();
    expect(remaining).toBe(3 * 60 * 1000); // 3 minutes left
  });

  it('should report 0 when refetch is allowed', () => {
    // Never marked refetch, so always allowed
    expect(limiter.getTimeUntilNextRefetch()).toBe(0);
  });
});
