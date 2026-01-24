import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SSECircuitBreaker } from './SSECircuitBreaker';

describe('SSECircuitBreaker', () => {
  let breaker: SSECircuitBreaker;
  let mockNow: number;

  beforeEach(() => {
    mockNow = 1000000;
    vi.spyOn(Date, 'now').mockImplementation(() => mockNow);
    breaker = new SSECircuitBreaker();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should start in closed state', () => {
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canAttemptConnection()).toBe(true);
  });

  it('should stay closed after 1-2 failures', () => {
    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canAttemptConnection()).toBe(true);

    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canAttemptConnection()).toBe(true);
  });

  it('should open after 3 failures', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    expect(breaker.getState()).toBe('open');
    expect(breaker.canAttemptConnection()).toBe(false);
  });

  it('should transition to half-open after cooldown', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');

    // Advance 5 minutes (cooldown period)
    mockNow += 5 * 60 * 1000;

    expect(breaker.canAttemptConnection()).toBe(true);
    expect(breaker.getState()).toBe('half-open');
  });

  it('should close on success in half-open state', () => {
    // Get to half-open
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    mockNow += 5 * 60 * 1000;
    breaker.canAttemptConnection(); // Triggers half-open

    breaker.onSuccess();

    expect(breaker.getState()).toBe('closed');
  });

  it('should reopen on failure in half-open state', () => {
    // Get to half-open
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    mockNow += 5 * 60 * 1000;
    breaker.canAttemptConnection();

    breaker.onFailure();

    expect(breaker.getState()).toBe('open');
  });

  it('should reset failure count on success', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onSuccess();

    // Two more failures shouldn't open circuit (counter was reset)
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');
  });

  it('should call onStateChange callback', () => {
    const callback = vi.fn();
    breaker = new SSECircuitBreaker({ onStateChange: callback });

    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    expect(callback).toHaveBeenCalledWith('open');
  });

  it('should reset correctly', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');

    breaker.reset();

    expect(breaker.getState()).toBe('closed');
    expect(breaker.canAttemptConnection()).toBe(true);
  });

  it('should report time until half-open correctly', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    // Advance 2 minutes
    mockNow += 2 * 60 * 1000;

    const remaining = breaker.getTimeUntilHalfOpen();
    expect(remaining).toBe(3 * 60 * 1000); // 3 minutes left
  });

  it('should report 0 time until half-open when not open', () => {
    expect(breaker.getTimeUntilHalfOpen()).toBe(0);
  });
});
