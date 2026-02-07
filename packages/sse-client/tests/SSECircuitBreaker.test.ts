import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SSECircuitBreaker } from '../src/sse/SSECircuitBreaker.js';
import type { CircuitState } from '../src/sse/SSECircuitBreaker.js';

describe('SSECircuitBreaker', () => {
  let breaker: SSECircuitBreaker;

  beforeEach(() => {
    vi.useFakeTimers();
    breaker = new SSECircuitBreaker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should start in closed state', () => {
    expect(breaker.getState()).toBe('closed');
  });

  it('should return true for canAttemptConnection in closed state', () => {
    expect(breaker.canAttemptConnection()).toBe(true);
  });

  it('should transition to open after failureThreshold failures', () => {
    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');

    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');

    breaker.onFailure();
    expect(breaker.getState()).toBe('open');
  });

  it('should return false for canAttemptConnection in open state', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    expect(breaker.getState()).toBe('open');
    expect(breaker.canAttemptConnection()).toBe(false);
  });

  it('should transition to half-open after cooldown period', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');

    // Advance time past the 5-minute cooldown
    vi.advanceTimersByTime(300_000);

    // canAttemptConnection triggers the transition to half-open
    expect(breaker.canAttemptConnection()).toBe(true);
    expect(breaker.getState()).toBe('half-open');
  });

  it('should return true for canAttemptConnection in half-open state', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    vi.advanceTimersByTime(300_000);

    expect(breaker.canAttemptConnection()).toBe(true);
    expect(breaker.getState()).toBe('half-open');
  });

  it('should transition from half-open to closed on success', () => {
    // Get to half-open state
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    vi.advanceTimersByTime(300_000);
    breaker.canAttemptConnection(); // triggers half-open

    expect(breaker.getState()).toBe('half-open');

    breaker.onSuccess();
    expect(breaker.getState()).toBe('closed');
  });

  it('should transition from half-open to open on failure', () => {
    // Get to half-open state
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    vi.advanceTimersByTime(300_000);
    breaker.canAttemptConnection(); // triggers half-open

    expect(breaker.getState()).toBe('half-open');

    breaker.onFailure();
    expect(breaker.getState()).toBe('open');
  });

  it('should reset to closed on onSuccess from any state', () => {
    // From closed
    breaker.onSuccess();
    expect(breaker.getState()).toBe('closed');

    // From open
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');
    breaker.onSuccess();
    expect(breaker.getState()).toBe('closed');

    // From half-open
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    vi.advanceTimersByTime(300_000);
    breaker.canAttemptConnection();
    expect(breaker.getState()).toBe('half-open');
    breaker.onSuccess();
    expect(breaker.getState()).toBe('closed');
  });

  it('should fire onStateChange callback on transitions', () => {
    const onStateChange = vi.fn();
    const trackedBreaker = new SSECircuitBreaker({ onStateChange });

    trackedBreaker.onFailure();
    trackedBreaker.onFailure();
    trackedBreaker.onFailure();

    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(onStateChange).toHaveBeenCalledWith('open');

    vi.advanceTimersByTime(300_000);
    trackedBreaker.canAttemptConnection();

    expect(onStateChange).toHaveBeenCalledTimes(2);
    expect(onStateChange).toHaveBeenCalledWith('half-open');

    trackedBreaker.onSuccess();

    expect(onStateChange).toHaveBeenCalledTimes(3);
    expect(onStateChange).toHaveBeenCalledWith('closed');
  });

  it('should not fire onStateChange if state does not change', () => {
    const onStateChange = vi.fn();
    const trackedBreaker = new SSECircuitBreaker({ onStateChange });

    // Already closed, calling onSuccess should not fire callback
    trackedBreaker.onSuccess();
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it('should return to closed state on reset()', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');

    breaker.reset();
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canAttemptConnection()).toBe(true);
  });

  it('should reset failure count on reset()', () => {
    // Accumulate 2 failures (below threshold)
    breaker.onFailure();
    breaker.onFailure();
    breaker.reset();

    // Now 1 more failure should not open the circuit (count was reset)
    breaker.onFailure();
    expect(breaker.getState()).toBe('closed');
  });

  it('should return correct getTimeUntilHalfOpen value', () => {
    // Not open -> returns 0
    expect(breaker.getTimeUntilHalfOpen()).toBe(0);

    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    expect(breaker.getState()).toBe('open');

    // Just opened -> full cooldown remaining
    expect(breaker.getTimeUntilHalfOpen()).toBe(300_000);

    // Advance 100s
    vi.advanceTimersByTime(100_000);
    expect(breaker.getTimeUntilHalfOpen()).toBe(200_000);

    // Advance another 200s (total 300s = cooldown)
    vi.advanceTimersByTime(200_000);
    expect(breaker.getTimeUntilHalfOpen()).toBe(0);
  });

  it('should return 0 for getTimeUntilHalfOpen when in closed or half-open state', () => {
    expect(breaker.getTimeUntilHalfOpen()).toBe(0);

    // Get to half-open
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();
    vi.advanceTimersByTime(300_000);
    breaker.canAttemptConnection();
    expect(breaker.getState()).toBe('half-open');
    expect(breaker.getTimeUntilHalfOpen()).toBe(0);
  });

  it('should support configurable failureThreshold', () => {
    const customBreaker = new SSECircuitBreaker({ failureThreshold: 5 });

    for (let i = 0; i < 4; i++) {
      customBreaker.onFailure();
    }
    expect(customBreaker.getState()).toBe('closed');

    customBreaker.onFailure();
    expect(customBreaker.getState()).toBe('open');
  });

  it('should support configurable cooldownMs', () => {
    const customBreaker = new SSECircuitBreaker({ cooldownMs: 10_000 });

    customBreaker.onFailure();
    customBreaker.onFailure();
    customBreaker.onFailure();
    expect(customBreaker.getState()).toBe('open');

    // Advance less than custom cooldown
    vi.advanceTimersByTime(9_999);
    expect(customBreaker.canAttemptConnection()).toBe(false);

    // Advance to reach cooldown
    vi.advanceTimersByTime(1);
    expect(customBreaker.canAttemptConnection()).toBe(true);
    expect(customBreaker.getState()).toBe('half-open');
  });

  it('should not allow connection in open state before cooldown', () => {
    breaker.onFailure();
    breaker.onFailure();
    breaker.onFailure();

    vi.advanceTimersByTime(299_999);
    expect(breaker.canAttemptConnection()).toBe(false);
    expect(breaker.getState()).toBe('open');
  });
});
